import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runInTx } from "../../../src/db/tx.ts";
import { blocksToYDoc } from "../../../src/modules/content/index.ts";
import { fileRefs } from "../../../src/modules/files/tables.ts";
import { seedPageDoc } from "../../harness/content.ts";
import {
  createPage,
  seedPagesWorld,
  startPagesHarness,
  uploadPngForPage,
  type PagesHarness,
} from "./test-helpers.ts";

let h: PagesHarness;

beforeAll(async () => {
  h = await startPagesHarness();
});

afterAll(async () => {
  await h.close();
});

describe("files any-session & derive file_refs (24.2)", () => {
  it("serves image and thumb at 200 for account index 1 without pin headers, and 404 when no access", async () => {
    const w = await seedPagesWorld(h);
    const pageId = await createPage(h, w.owner, {
      workspaceId: w.workspaceId,
      teamId: w.openTeamId,
      title: "SharedImagePage",
    });
    const fileId = await uploadPngForPage(h, w.owner, { workspaceId: w.workspaceId, pageId });

    // Device has [outsider at index 0, member at index 1]; no x-tn-account / x-tn-user pin headers sent
    const multiDevice = h.signInDevice([w.outsider.user, w.member.user]);
    const imgRes = await fetch(`${h.appUrl}/api/v1/files/${fileId}`, { headers: multiDevice.deviceHeaders });
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers.get("content-type")).toContain("image/png");

    const thumbRes = await fetch(`${h.appUrl}/api/v1/files/${fileId}/thumb`, { headers: multiDevice.deviceHeaders });
    expect(thumbRes.status).toBe(200);
    expect(thumbRes.headers.get("content-type")).toContain("image/webp");

    // Outsider alone (no workspace access) -> 404
    const deniedImg = await fetch(`${h.appUrl}/api/v1/files/${fileId}`, { headers: w.outsider.deviceHeaders });
    expect(deniedImg.status).toBe(404);
    const deniedThumb = await fetch(`${h.appUrl}/api/v1/files/${fileId}/thumb`, { headers: w.outsider.deviceHeaders });
    expect(deniedThumb.status).toBe(404);

    // Unauthenticated (no cookie) -> 401
    const anonImg = await fetch(`${h.appUrl}/api/v1/files/${fileId}`, { headers: { origin: h.origin } });
    expect(anonImg.status).toBe(401);
  });

  it("upload -> derive-blocks -> writes file_refs row via the real files service", async () => {
    const w = await seedPagesWorld(h);
    const pageId = await createPage(h, w.owner, {
      workspaceId: w.workspaceId,
      teamId: w.openTeamId,
      title: "DerivedRefsPage",
    });
    const fileId = await uploadPngForPage(h, w.owner, { workspaceId: w.workspaceId, pageId });

    const doc = blocksToYDoc([
      { id: "img-1", type: "image", props: { url: `/api/v1/files/${fileId}`, caption: "Diagram" } },
    ]);
    await seedPageDoc(h.db.orm, { pageId, ydoc: Buffer.from((await import("yjs")).encodeStateAsUpdate(doc)) });
    await runInTx(h.db.pool, (tx) =>
      h.jobs.enqueue(tx, "derive-blocks", { v: 1, workspaceId: w.workspaceId, pageId }),
    );
    await h.runJobs(["derive-blocks"]);

    const refs = await h.db.orm
      .select()
      .from(fileRefs)
      .where(and(eq(fileRefs.workspaceId, w.workspaceId), eq(fileRefs.pageId, pageId)));
    expect(refs.map((r) => r.fileId)).toEqual([fileId]);
  });
});
