import { describe, expect, it } from "vitest";
import type { ActivityRow } from "../../../db/activity.ts";
import type { WriteTx } from "../../../db/tx.ts";
import { newId } from "../../../ids.ts";
import { createAfterActivityHandler } from "./after-activity.ts";

async function enqueuedFor(activity: Pick<ActivityRow, "verb" | "diff">): Promise<string[]> {
  const names: string[] = [];
  const handler = createAfterActivityHandler({
    jobs: {
      enqueue: async (_tx, name) => {
        names.push(name);
      },
    },
  });
  await handler({} as WriteTx, { ...activity, id: newId(), workspaceId: newId() } as ActivityRow);
  return names;
}

describe("createAfterActivityHandler", () => {
  it("enqueues notify-activity for a comment, and nothing for an imported comment or an anchor heal", async () => {
    expect(await enqueuedFor({ verb: "comment.created" })).toEqual(["notify-activity"]);
    expect(await enqueuedFor({ verb: "comment.created", diff: { v: 1, imported: true } })).toEqual([]);
    expect(await enqueuedFor({ verb: "comment.deleted" })).toEqual(["notify-activity"]);
    expect(await enqueuedFor({ verb: "thread.anchors_healed" })).toEqual([]);
  });

  it("enqueues notify-activity when pages are trashed, restored or deleted, so badges are recounted", async () => {
    for (const verb of ["page.trashed", "page.restored", "page.deleted"]) {
      expect(await enqueuedFor({ verb })).toEqual(["notify-activity"]);
    }
  });
});
