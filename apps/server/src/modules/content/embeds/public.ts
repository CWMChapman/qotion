import { DeriveEmbedsV1, SweepOrphanInlineV1 } from "@tn/core/contracts";
import type { JobSpec } from "../../../infra/jobs/port.ts";
import { deriveEmbedsHandler, type DeriveEmbedsDeps } from "./derive.ts";
import { sweepOrphanInlineHandler, type SweepOrphanInlineDeps } from "./sweep.ts";

export { embedsOnPagesAccessChanged, type EmbedsAccessHookDeps } from "./access-hook.ts";
export { embedsOnPageRestored, type EmbedsPageRestoredDeps } from "./restore-block.ts";
export type { DeriveEmbedsDeps } from "./derive.ts";
export { embedsOnBodyDerived, type EmbedsBodyDerivedDeps } from "./handler.ts";
export type { SweepOrphanInlineDeps } from "./sweep.ts";

// Both burst: at one job per 2 s poll, a few busy pages queue up for minutes and a removed inline database
// reaches Trash that much later. One consumer each, so jobs still run one at a time.
export function deriveEmbedsJob(deps: DeriveEmbedsDeps): JobSpec<DeriveEmbedsV1> {
  return {
    name: "derive-embeds",
    schema: DeriveEmbedsV1,
    handler: deriveEmbedsHandler(deps),
    burst: true,
  };
}

export function sweepOrphanInlineJob(deps: SweepOrphanInlineDeps): JobSpec<SweepOrphanInlineV1> {
  return {
    name: "sweep-orphan-inline",
    schema: SweepOrphanInlineV1,
    handler: sweepOrphanInlineHandler(deps),
    burst: true,
  };
}
