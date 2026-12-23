import type { PageCover, Row, RowId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import type { Ctx } from "./actions.ts";
import { type DbState, emptyState, setRows } from "./events.ts";
import { setRowCover } from "./rowCover.ts";

const ROW = "01950000-0000-7000-8000-000000000050" as RowId;
const gallery = (id: string): PageCover => ({ v: 1, kind: "gallery", id });
const OLD = gallery("old");
const row = { id: ROW, collectionId: "c", position: "a0", cover: OLD } as unknown as Row;

function setup() {
  const answers: Array<{ ok: () => void; fail: () => void }> = [];
  const send = vi.fn(() => new Promise((ok, fail) => answers.push({ ok: () => ok(undefined), fail: () => fail(new Error("no")) })));
  let state: DbState = setRows(emptyState(), { id: row.collectionId, rows: [row] });
  let ids = 0;
  const c = {
    deps: { api: { setRowCover: send } },
    get: () => state,
    update: (fn: (s: DbState) => DbState) => void (state = fn(state)),
    epoch: () => 0,
    write: () => ({ clientMutationId: `m${++ids}` }),
  } as unknown as Ctx;
  const answer = async (n: number) => {
    await vi.waitFor(() => expect(answers.length).toBeGreaterThan(n));
    return answers[n] as { ok: () => void; fail: () => void };
  };
  const refetch = () => (state = setRows(state, { id: row.collectionId, rows: [row] }));
  return { c, answer, refetch, cover: () => state.rows[ROW]?.cover, state: () => state };
}

describe("a row's cover", () => {
  it("keeps the later pick when an earlier write is refused, over a refetch too", async () => {
    const t = setup();
    const a = setRowCover(t.c, ROW, gallery("a"));
    const b = setRowCover(t.c, ROW, gallery("b"));
    (await t.answer(0)).fail();
    await expect(a).rejects.toThrow("no");
    t.refetch();
    expect(t.cover()).toEqual(gallery("b"));
    (await t.answer(1)).ok();
    await b;
    expect(t.cover()).toEqual(gallery("b"));
    expect(t.state().pending).toEqual({});
  });

  it("rolls back to the last confirmed cover", async () => {
    const t = setup();
    const a = setRowCover(t.c, ROW, gallery("a"));
    const b = setRowCover(t.c, ROW, null);
    (await t.answer(0)).ok();
    await a;
    (await t.answer(1)).fail();
    await expect(b).rejects.toThrow("no");
    expect(t.cover()).toEqual(gallery("a"));
  });
});
