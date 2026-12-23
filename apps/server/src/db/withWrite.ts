import type pg from "pg";
import { AppError } from "../errors.ts";
import { encodeBusMessage } from "../infra/bus/encode.ts";
import type { Bus } from "../infra/bus/port.ts";
import type { Jobs } from "../infra/jobs/port.ts";
import { findByMutation, insertActivity, toBusMessage, type ActivityInput, type ActivityRow } from "./activity.ts";
import { nextSeq } from "./counters.ts";
import { actorId, type ServiceCtx } from "./ctx.ts";
import { scoped, type Scoped } from "./scoped.ts";
import { runInTx, type WriteTx } from "./tx.ts";

export type { ActivityInput, ActivityRow } from "./activity.ts";

export type WriteIntent = { verb: string; targetType: string; targetId?: string };
export type AfterActivityHook = (tx: WriteTx, activity: ActivityRow) => Promise<void>;
export type WriteDeps = {
  pool: pg.Pool;
  jobs: Jobs;
  bus: Bus;
  newId: () => string;
  afterActivity: AfterActivityHook[];
};

const IDEMPOTENCY_CONSTRAINT = "activity_idempotency_uq";

function isIdempotencyViolation(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  if (Reflect.get(err, "code") === "23505" && Reflect.get(err, "constraint") === IDEMPOTENCY_CONSTRAINT) return true;
  const cause: unknown = Reflect.get(err, "cause");
  return cause !== undefined && cause !== err && isIdempotencyViolation(cause);
}

function matchesIntent(prior: Pick<ActivityInput, "verb" | "targetType" | "targetId">, intent: WriteIntent): boolean {
  return (
    prior.verb === intent.verb &&
    prior.targetType === intent.targetType &&
    (intent.targetId === undefined || prior.targetId === intent.targetId)
  );
}

/** Fail closed: an event needs a team audience unless the writer says it is workspace-wide. */
function toStoredInput(input: ActivityInput): Omit<ActivityInput, "workspaceWide"> {
  if (input.event !== undefined && input.teamId === undefined && input.workspaceWide !== true) {
    throw new AppError("INTERNAL", "withWrite: an activity event needs a teamId or workspaceWide");
  }
  const { verb, targetType, targetId, teamId, fromTeamId, event, diff } = input;
  return {
    verb,
    targetType,
    targetId,
    ...(teamId === undefined ? {} : { teamId }),
    ...(fromTeamId === undefined ? {} : { fromTeamId }),
    ...(event === undefined ? {} : { event }),
    ...(diff === undefined ? {} : { diff }),
  };
}

type Outcome<R> = { kind: "replayed"; result: R } | { kind: "unchanged"; result: R } | { kind: "written"; result: R; row: ActivityRow };

/**
 * The one write pipeline: lookup by (workspace, actor, clientMutationId) -> replay or `run` -> seq ->
 * activity row (skipped when `run` reports a no-op with `activity: null`) -> `afterActivity` hooks -> COMMIT -> bus publish. Everything before COMMIT shares one
 * transaction, so a throw anywhere (run, hook) leaves no row and publishes nothing.
 */
export async function withWrite<R>(
  deps: WriteDeps,
  ctx: ServiceCtx,
  spec: {
    intent: WriteIntent;
    run: (tx: WriteTx, s: Scoped) => Promise<{ result: R; activity: ActivityInput | null }>;
    replay: (tx: WriteTx, s: Scoped, prior: ActivityRow) => Promise<R>;
  },
): Promise<R> {
  const attempt = (): Promise<Outcome<R>> =>
    runInTx(deps.pool, async (tx): Promise<Outcome<R>> => {
      const s = scoped(tx, ctx.workspaceId);
      const actor = actorId(ctx.actor);
      const prior = await findByMutation(tx, ctx.workspaceId, actor, ctx.clientMutationId);
      if (prior !== null) {
        if (!matchesIntent(prior, spec.intent)) {
          throw new AppError("IDEMPOTENCY_CONFLICT", "clientMutationId was already used for a different write");
        }
        return { kind: "replayed", result: await spec.replay(tx, s, prior) };
      }

      const { result, activity } = await spec.run(tx, s);
      if (activity === null) return { kind: "unchanged", result }; // a no-op: no row, seq or event
      // A retry's intent is compared with the stored row, so the row must agree with the intent.
      if (!matchesIntent(activity, spec.intent)) throw new Error(`withWrite: activity ${activity.verb}/${activity.targetType}/${activity.targetId} does not match intent ${spec.intent.verb}/${spec.intent.targetType}`);
      const stored = toStoredInput(activity);
      const seq = await nextSeq(tx, ctx.workspaceId);
      const row: ActivityRow = {
        ...stored,
        id: deps.newId(),
        seq,
        workspaceId: ctx.workspaceId,
        actorId: actor,
        actorKind: ctx.actor.kind,
        actorClientId: ctx.actor.kind === "agent" ? ctx.actor.clientId : null,
        clientMutationId: ctx.clientMutationId,
        requestId: ctx.requestId,
        at: ctx.now,
      };
      // Fail the write loudly (rollback) rather than commit an event the bus cannot carry.
      encodeBusMessage(toBusMessage(row));
      await insertActivity(tx, row);
      for (const hook of deps.afterActivity) await hook(tx, row);
      return { kind: "written", result, row };
    });

  let outcome: Outcome<R>;
  try {
    outcome = await attempt();
  } catch (err) {
    // A concurrent writer committed the same key first; the loser rolled back and now sees it as a replay.
    if (!isIdempotencyViolation(err)) throw err;
    outcome = await attempt();
  }

  if (outcome.kind === "written") {
    try {
      deps.bus.publish(toBusMessage(outcome.row));
    } catch {
      // The write is committed; the bus is lossy by contract and clients reconcile by seq.
    }
  }
  return outcome.result;
}
