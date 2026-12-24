import { inflateRawSync } from "node:zlib";
import { ApiError, type PageId } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { blocksToYDoc } from "../../../src/modules/content/index.ts";
import { seedPageDoc } from "../../harness/content.ts";
import { apiJson, createPage, makePngBytes, seedPagesWorld, startPagesHarness, uploadPngForPage, type PagesHarness, type PagesWorld, type Person } from "./test-helpers.ts";

type Blocks = Parameters<typeof blocksToYDoc>[0];

let h: PagesHarness;
let w: PagesWorld;

beforeAll(async () => {
  h = await startPagesHarness();
  w = await seedPagesWorld(h);
});

afterAll(async () => {
  await h.close();
});

const text = (value: string) => ({ type: "text" as const, text: value, styles: {} });
const linkTo = (pageId: string) => ({ type: "pageMention" as const, props: { pageId } });

const write = (pageId: PageId, blocks: Blocks) => seedPageDoc(h.db.orm, { pageId, ydoc: Y.encodeStateAsUpdate(blocksToYDoc(blocks)) });
const page = (title: string, parentPageId?: PageId, teamId = w.openTeamId) =>
  createPage(h, w.owner, { workspaceId: w.workspaceId, teamId, title, ...(parentPageId === undefined ? {} : { parentPageId }) });

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await apiJson<T>(h, w.owner, { method: "POST", path: `/api/v1/workspaces/${w.workspaceId}${path}`, body });
  if (res.status >= 300) throw new Error(`${path}: ${res.status} ${JSON.stringify(res.data)}`);
  return res.data;
}

/** Reads an archive through its central directory, as an unzip program does. */
function unzip(zip: Buffer): Map<string, Buffer> {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  const out = new Map<string, Buffer>();
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < zip.readUInt16LE(end + 10); i += 1) {
    const [method, packed, nameLength, offset] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28), zip.readUInt32LE(at + 42)];
    const start = offset + 30 + zip.readUInt16LE(offset + 26);
    const body = zip.subarray(start, start + packed);
    out.set(zip.toString("utf8", at + 46, at + 46 + nameLength), method === 0 ? body : inflateRawSync(body));
    at += 46 + nameLength;
  }
  return out;
}

const get = (who: Person, path: string) => fetch(`${h.appUrl}/api/v1/workspaces/${w.workspaceId}${path}`, { headers: who.headers });

async function exported(who: Person, path: string): Promise<Map<string, Buffer>> {
  const res = await get(who, path);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("application/zip");
  expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename=".+\.zip"/);
  return unzip(Buffer.from(await res.arrayBuffer()));
}

const read = (files: Map<string, Buffer>, name: string): string => {
  const found = files.get(name);
  if (found === undefined) throw new Error(`${name} is not in: ${[...files.keys()].join(", ")}`);
  return found.toString("utf8");
};

describe("page archives", () => {
  it("packs a page, its subpages and attachments, with links that work between the files", async () => {
    const outside = await page("Elsewhere");
    const trip = await page("Rejse: København / Århus");
    const child = await page("Packing (list)", trip);
    const twin = await page("packing (list)", trip);
    const photo = await uploadPngForPage(h, w.owner, { workspaceId: w.workspaceId, pageId: trip, name: "my photo.png" });
    await write(trip, [
      { type: "paragraph", content: [text("See "), linkTo(child), text(", "), linkTo(outside), text(" and "), { type: "mention", props: { userId: w.owner.id } }, text(" on "), { type: "dateMention", props: { date: "2026-12-24" } }] },
      { type: "image", props: { url: `/api/v1/files/${photo}`, caption: "Us" } },
      { type: "file", props: { url: `/api/v1/files/${photo}`, name: "original.png" } },
    ]);
    await write(child, [{ type: "paragraph", content: [text("Back to "), linkTo(trip)] }]);

    const files = await exported(w.owner, `/pages/${trip}/export`);
    const root = "Rejse København Århus";
    const names = [...files.keys()].sort();
    const children = names.filter((name) => name.startsWith(`${root}/`));
    expect(names).toEqual([...children, `${root}.md`, "files/my photo.png"].sort());
    // Two titles that differ only by case get names that differ on every file system.
    expect(children.map((name) => name.toLowerCase()).sort()).toEqual([`${root}/packing (list) 2.md`, `${root}/packing (list).md`].map((name) => name.toLowerCase()).sort());

    const body = read(files, `${root}.md`);
    expect(body).toContain("# Rejse: København / Århus");
    expect(body).toContain("a page outside this export");
    expect(body).toContain("@Alice on 2026-12-24");
    expect(body).toContain("(files/my%20photo.png)");
    expect(body).toContain("[original.png](files/my%20photo.png)");
    expect(body).not.toMatch(/\/api\/v1|tntag|@page/);
    const linked = /\[Packing \(list\)\]\(([^)]+)\)/.exec(body)?.[1] ?? "";
    const childFile = decodeURIComponent(linked);
    expect(read(files, childFile)).toContain("Back to [Rejse: København / Århus](../Rejse%20K%C3%B8benhavn%20%C3%85rhus.md)");
    expect(files.get("files/my photo.png")?.subarray(0, 8)).toEqual((await makePngBytes()).subarray(0, 8));
    expect(twin).not.toBe(child);
  });

  it("writes a database as a CSV and a page per row, and links the inline database to it", async () => {
    const host = await page("Coffee log");
    const created = await post<{ collection: { id: PageId }; properties: { def: { id: string } }[] }>("/collections", { parent: { type: "page", pageId: host }, inline: true, title: "Beans" });
    const db = created.collection.id;
    const titleId = created.properties[0]?.def.id ?? "";
    const prop = async (name: string, type: string, config?: object) =>
      (await post<{ property: { def: { id: string } } }>(`/collections/${db}/properties`, { name, type, ...(config === undefined ? {} : { config }) })).property.def.id;
    const [grams, bought, done, note] = [await prop("Grams", "number"), await prop("Bought", "date"), await prop("Finished", "checkbox"), await prop("Note", "text")];
    const { row } = await post<{ row: { id: PageId } }>(`/collections/${db}/rows`, {
      props: { [titleId]: [{ text: "Kenya, AA" }], [grams]: 1250, [bought]: { start: "2026-12-01" }, [done]: true, [note]: [{ text: 'Says "wow"\nTwice' }] },
    });
    await write(row.id, [{ type: "paragraph", content: [text("Tastes of blackcurrant")] }]);
    await write(host, [{ type: "databaseView", props: { databaseId: db, viewId: "" } }]);

    const files = await exported(w.owner, `/pages/${host}/export`);
    expect([...files.keys()].sort()).toEqual([
      "Coffee log.md",
      "Coffee log/Beans.csv",
      "Coffee log/Beans.md",
      "Coffee log/Beans/Kenya, AA.md",
    ]);
    expect(read(files, "Coffee log.md")).toContain("[Beans (database)](Coffee%20log/Beans.csv)");
    expect(read(files, "Coffee log/Beans.csv")).toBe('\uFEFFName,Grams,Bought,Finished,Note\r\n"Kenya, AA",1250,2026-12-01,true,"Says ""wow""\nTwice"\r\n');
    const rowPage = read(files, "Coffee log/Beans/Kenya, AA.md");
    expect(rowPage).toContain("- **Grams:** 1250");
    expect(rowPage).toContain("Tastes of blackcurrant");

    const alone = await exported(w.owner, `/pages/${row.id}/export`);
    expect([...alone.keys()].sort()).toEqual(["Kenya, AA.md"]);
    expect(read(alone, "Kenya, AA.md")).toContain("- **Grams:** 1250");
  });

  it("refuses strangers, pages of a private teamspace and pages in Trash", async () => {
    const secret = await page("Secret", undefined, w.privateTeamId);
    const gone = await page("Gone");
    await post(`/pages/${gone}/trash`, {});
    expect((await get(w.outsider, `/pages/${gone}/export`)).status).toBe(404);
    expect((await get(w.outsider, "/export")).status).toBe(404);
    expect((await get(w.member, `/pages/${secret}/export`)).status).toBe(404);
    const trashed = await get(w.owner, `/pages/${gone}/export`);
    expect(ApiError.parse(await trashed.json()).error.code).toBe("PAGE_TRASHED");
  });
});

describe("workspace archives", () => {
  it("holds a folder per teamspace the person is in, and nothing of the others", async () => {
    const secret = await page("Plans for the party", undefined, w.privateTeamId);
    const shared = await page("Shared page");
    await write(shared, [{ type: "paragraph", content: [linkTo(secret)] }]);

    const owner = await exported(w.owner, "/export");
    const member = await exported(w.member, "/export");
    expect([...owner.keys()].some((name) => name.endsWith("/Plans for the party.md"))).toBe(true);
    expect([...member.keys()].some((name) => name.endsWith("/Shared page.md"))).toBe(true);
    const everything = [...member].map(([name, data]) => name + data.toString("utf8")).join("\n");
    expect(everything).not.toContain("Plans for the party");
    expect([...member.keys()].some((name) => name.includes("Gone"))).toBe(false);
  });
});
