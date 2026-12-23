import { readFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createRecordedFetch, type RecordedEntry } from "../../../../infra/fetch/recorded.ts";
import { loadPageBlocks } from "./blocks.ts";
import { createNotionClient } from "./client.ts";
import { createNotionApiSource } from "./index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const RECORDED_DIR = join(here, "__recorded__");
const EVENT_PLANNER_ID = "5a1c0de0000040008000000000000001";
const TASK_LIST_ID = "7a5c0de0000040008000000000000001";

const viewsNotFound = (databaseId: string): RecordedEntry => ({
  method: "GET",
  url: `https://api.notion.com/v1/views?database_id=${databaseId}&page_size=100`,
  status: 404,
  response: { object: "error", status: 404, code: "object_not_found", message: "not found" },
});

async function loadRecorded(name: string): Promise<RecordedEntry[]> {
  const raw = await readFile(join(RECORDED_DIR, name), "utf8");
  return JSON.parse(raw) as RecordedEntry[];
}

describe("createNotionApiSource (recorded)", () => {
  it("loads 4 rows, 20 properties, 8 views, bodies with both image kinds, and retries 429 once with sleep(1000)", async () => {
    const entries = (await loadRecorded("event-planner-small.json")).concat(viewsNotFound(EVENT_PLANNER_ID));
    const sleeps: number[] = [];
    const warnings: string[] = [];

    const source = createNotionApiSource({
      fetch: createRecordedFetch(entries),
      token: "test-token-do-not-leak",
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      warn: (msg) => warnings.push(msg),
    });

    const exp = await source.load(EVENT_PLANNER_ID);

    expect(exp.source).toBe("api");
    expect(exp.database.id).toBe(EVENT_PLANNER_ID);
    expect(exp.database.title).toBe("Event Planner");
    expect(exp.rows).toHaveLength(4);
    expect(exp.properties).toHaveLength(20);
    expect(exp.views).toHaveLength(8);
    expect(warnings).toEqual([expect.stringContaining("status 404")]);
    expect(sleeps).toEqual([1000]);

    const body1 = exp.bodies["11111111111141118111111111111101"] ?? [];
    const body2 = exp.bodies["11111111111141118111111111111102"] ?? [];
    const img1 = body1.find((b) => b.type === "image");
    const img2 = body2.find((b) => b.type === "image");
    expect(img1?.image?.kind).toBe("notion-hosted");
    expect(img2?.image?.kind).toBe("external");

    const callout = body2.find((b) => b.type === "callout");
    expect(callout).toMatchObject({
      type: "callout",
      content: [{ type: "text", text: "Remember the keys" }],
    });

    const row2 = exp.rows.find((r) => r.id === "11111111111141118111111111111102");
    expect(row2?.props["Event Date"]).toEqual({
      type: "date",
      start: "2026-10-25T14:30:00",
      end: null,
      isDatetime: true,
      timeZone: "Asia/Kolkata",
    });
  });

  it("contains no unscrubbed tokens, emails, or user objects in __recorded__", async () => {
    const files = await readdir(RECORDED_DIR);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const content = await readFile(join(RECORDED_DIR, file), "utf8");
      expect(content).not.toMatch(/secret_|ntn_|@[a-z0-9-]+\.[a-z]/i);
    }
  });

  it("includes request_id and never the token in a 401 error message", async () => {
    const token = "super-secret-notion-token-xyz";
    const fetch = createRecordedFetch([
      {
        method: "GET",
        url: "https://api.notion.com/v1/databases/db-unauth",
        status: 401,
        response: {
          object: "error",
          status: 401,
          code: "unauthorized",
          message: `API token ${token} is invalid.`,
          request_id: "req-401-abc",
        },
      },
    ]);

    const source = createNotionApiSource({ fetch, token });

    let caught: unknown;
    try {
      await source.load("db-unauth");
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(Error);
    const msg = (caught as Error).message;
    expect(msg).toContain("req-401-abc");
    expect(msg).not.toContain(token);
  });

  it("reads views, description and edit times through the Views API", async () => {
    const warnings: string[] = [];
    const entries = await loadRecorded("task-list-views.json");
    const source = createNotionApiSource({ fetch: createRecordedFetch(entries), token: "t", warn: (m) => warnings.push(m) });

    const exp = await source.load(TASK_LIST_ID);

    expect(warnings).toEqual([]);
    expect(exp.database.description).toBe("A small invented task board.\nOpen a card to add notes.");
    expect(exp.properties.map((p) => p.type)).toEqual(["title", "select", "created_time", "last_edited_time", "created_by"]);
    expect(exp.rows[0]?.lastEditedTime).toBe("2026-12-09T17:40:00.000Z");
    expect(Object.keys(exp.rows[0]?.props ?? {})).toEqual(["Name", "Status"]);
    expect(exp.views.map((v) => [v.name, v.type])).toEqual([["Board View", "board"], ["", "list"], ["Gallery", "gallery"]]);
    expect(exp.views[0]).toMatchObject({
      visible: ["Name"],
      groupBy: { property: "Status", sort: "manual", hideEmpty: false },
      cover: { type: "page_content" },
      coverSize: "medium",
      cardLayout: "list",
      sorts: [{ property: "Last edited", direction: "descending" }],
      quickFilters: [{ property: "Status", operator: "enum_is" }],
      filter: {
        type: "group",
        operator: "and",
        filters: [
          { property: "Status", operator: "enum_is_not", value: { type: "is_option", value: "Sketches" } },
          { property: "Date Created", operator: "date_is_within", value: { type: "range", value: "past_week" } },
          { property: "Created by", operator: "person_is", value: { type: "me" } },
        ],
      },
    });
    expect(exp.views[1]?.visible).toEqual(["Name", "Date Created"]);
    expect(exp.views[1]?.filter).toEqual({ type: "unsupported", reason: "a filter on a Notion user: users are not mapped" });
  });

  it("falls back to the saved view file on a 4xx from the Views API", async () => {
    const warnings: string[] = [];
    const entries = (await loadRecorded("event-planner-small.json")).concat(viewsNotFound(EVENT_PLANNER_ID));
    const source = createNotionApiSource({
      fetch: createRecordedFetch(entries),
      token: "t",
      sleep: async () => {},
      warn: (m) => warnings.push(m),
    });

    const exp = await source.load(EVENT_PLANNER_ID);

    expect(exp.views).toHaveLength(8);
    expect(warnings).toEqual([expect.stringContaining("status 404")]);
  });

  it("fails the import, without falling back, when the Views API stays rate limited", async () => {
    const recorded = (await loadRecorded("task-list-views.json")).filter((e) => !e.url.includes("/views"));
    const limited: RecordedEntry = { ...viewsNotFound(TASK_LIST_ID), status: 429, response: { message: "slow down" } };
    const fetch = createRecordedFetch(recorded.concat(Array.from({ length: 5 }, () => limited)));
    const source = createNotionApiSource({ fetch, token: "t", sleep: async () => {} });

    await expect(source.load(TASK_LIST_ID)).rejects.toMatchObject({ details: { status: 429 } });
  });

  it("skips and warns about one view of an unexpected shape and keeps the others", async () => {
    const warnings: string[] = [];
    const entries = (await loadRecorded("task-list-views.json")).map((e) =>
      /\/views\/[^?]+$/.test(e.url) && JSON.stringify(e.response).includes("Gallery")
        ? { ...e, response: { ...(e.response as object), configuration: { properties: [{ visible: true }] } } }
        : e,
    );
    const source = createNotionApiSource({ fetch: createRecordedFetch(entries), token: "t", warn: (m) => warnings.push(m) });

    const exp = await source.load(TASK_LIST_ID);

    expect(exp.views.map((v) => v.name)).toEqual(["Board View", ""]);
    expect(warnings).toEqual([expect.stringContaining("properties.0.property_id")]);
  });

  it("returns empty views and emits a warning when the Views API 404s and no file is saved", async () => {
    const warnings: string[] = [];
    const fetch = createRecordedFetch([
      viewsNotFound("otherdb123"),
      {
        method: "GET",
        url: "https://api.notion.com/v1/databases/otherdb123",
        status: 200,
        response: {
          id: "otherdb123",
          title: [{ plain_text: "Other DB" }],
          properties: { Name: { name: "Name", type: "title", title: {} } },
        },
      },
      {
        method: "POST",
        url: "https://api.notion.com/v1/data_sources/otherdb123/query",
        body: { page_size: 100 },
        status: 200,
        response: { results: [], has_more: false, next_cursor: null },
      },
    ]);

    const source = createNotionApiSource({
      fetch,
      token: "t",
      warn: (msg) => warnings.push(msg),
    });

    const exp = await source.load("otherdb123");
    expect(exp.views).toEqual([]);
    expect(warnings).toEqual([expect.stringContaining("status 404"), expect.stringContaining("otherdb123")]);
  });

  it("caps block children recursion at depth 3 and retries 5xx up to 5 tries", async () => {
    const sleeps: number[] = [];
    const fetch = createRecordedFetch([
      {
        method: "GET",
        url: "https://api.notion.com/v1/blocks/root/children?page_size=100",
        status: 200,
        response: { results: [{ id: "d1", type: "bulleted_list_item", has_children: true, bulleted_list_item: { rich_text: [{ plain_text: "1" }] } }] },
      },
      {
        method: "GET",
        url: "https://api.notion.com/v1/blocks/d1/children?page_size=100",
        status: 200,
        response: { results: [{ id: "d2", type: "bulleted_list_item", has_children: true, bulleted_list_item: { rich_text: [{ plain_text: "2" }] } }] },
      },
      {
        method: "GET",
        url: "https://api.notion.com/v1/blocks/d2/children?page_size=100",
        status: 200,
        response: { results: [{ id: "d3", type: "bulleted_list_item", has_children: true, bulleted_list_item: { rich_text: [{ plain_text: "3" }] } }] },
      },
      {
        method: "GET",
        url: "https://api.notion.com/v1/blocks/d3/children?page_size=100",
        status: 200,
        response: { results: [{ id: "d4", type: "bulleted_list_item", has_children: true, bulleted_list_item: { rich_text: [{ plain_text: "4" }] } }] },
      },
    ]);

    const client = createNotionClient({ fetch, token: "t", sleep: async (ms) => { sleeps.push(ms); } });
    const blocks = await loadPageBlocks(client, "root");
    expect(blocks[0]?.children?.[0]?.children?.[0]?.children?.[0]?.children).toBeUndefined();

    const failFetch = createRecordedFetch(
      Array.from({ length: 5 }, () => ({
        method: "GET" as const,
        url: "https://api.notion.com/v1/databases/d",
        status: 503,
        response: { message: "unavailable", request_id: "req-503" },
      })),
    );
    const failClient = createNotionClient({
      fetch: failFetch,
      token: "t",
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    await expect(failClient.getDatabase("d")).rejects.toMatchObject({
      code: "IMPORT_SOURCE_FAILED",
      message: expect.stringContaining("req-503"),
    });
    expect(sleeps).toEqual([1000, 2000, 4000, 8000]);
  });
});

describe("createNotionApiSource: database templates", () => {
  it("reads each template's name, default flag, emoji and body", async () => {
    const api = "https://api.notion.com/v1";
    const templateId = "c1000000-0000-4000-8000-000000000001";
    const get = (path: string, response: unknown): RecordedEntry => ({ method: "GET", url: `${api}${path}`, status: 200, response });
    const entries = (await loadRecorded("task-list-views.json")).filter((e) => !e.url.includes("/templates"));
    const dataSourceId = "b1000000-0000-4000-8000-000000000001";
    const source = createNotionApiSource({
      fetch: createRecordedFetch(
        entries.concat([
          get(`/data_sources/${dataSourceId}/templates?page_size=100`, { templates: [{ id: templateId, name: "New Task", is_default: true }], has_more: false }),
          get(`/pages/${templateId}`, { id: templateId, created_time: "2026-01-01T00:00:00.000Z", icon: { type: "emoji", emoji: "🧪" }, properties: {} }),
          get(`/blocks/${templateId}/children?page_size=100`, {
            results: [{ id: "c1000000-0000-4000-8000-000000000002", type: "heading_1", heading_1: { rich_text: [{ plain_text: "To Do" }] } }],
            has_more: false,
          }),
        ]),
      ),
      token: "t",
    });

    const exp = await source.load(TASK_LIST_ID);

    const id = templateId.replaceAll("-", "");
    expect(exp.templates).toEqual([{ id, name: "New Task", isDefault: true, icon: "🧪", props: {} }]);
    expect(exp.bodies[id]).toMatchObject([{ type: "heading", level: 1 }]);
  });

  it("skips only the template Notion refuses to read", async () => {
    const api = "https://api.notion.com/v1";
    const [shut, open] = ["c1000000-0000-4000-8000-000000000003", "c1000000-0000-4000-8000-000000000004"];
    const get = (path: string, response: unknown, status = 200): RecordedEntry => ({ method: "GET", url: `${api}${path}`, status, response });
    const entries = (await loadRecorded("task-list-views.json")).filter((e) => !e.url.includes("/templates"));
    const warnings: string[] = [];
    const source = createNotionApiSource({
      fetch: createRecordedFetch(
        entries.concat([
          get("/data_sources/b1000000-0000-4000-8000-000000000001/templates?page_size=100", {
            templates: [{ id: shut, name: "Shut", is_default: false }, { id: open, name: "Open", is_default: false }],
            has_more: false,
          }),
          get(`/pages/${shut}`, { message: "restricted" }, 403),
          get(`/pages/${open}`, { id: open, created_time: "2026-01-01T00:00:00.000Z", properties: {} }),
          get(`/blocks/${open}/children?page_size=100`, { results: [], has_more: false }),
        ]),
      ),
      token: "t",
      warn: (message) => warnings.push(message),
    });

    const exp = await source.load(TASK_LIST_ID);

    expect(exp.templates?.map((t) => t.name)).toEqual(["Open"]);
    expect(warnings.filter((w) => w.includes('"Shut" (status 403)'))).toHaveLength(1);
  });
});
