// @vitest-environment jsdom
import type { UserId } from "@tn/core/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureApi } from "../api/index.ts";
import { toastStore } from "../ui/index.ts";
import { downloadArchive } from "./archive.ts";

const USER = "01950000-0000-7000-8000-000000000001" as UserId;
const PATH = "/api/v1/workspaces/w/export";
const run = (name = "Trip: plan") => downloadArchive({ path: PATH, account: 2, userId: USER, name });

let saved: string[];
let shown: string[];

beforeEach(() => {
  saved = [];
  shown = [];
  URL.createObjectURL = () => "blob:test";
  URL.revokeObjectURL = () => undefined;
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function click(this: HTMLAnchorElement) {
    saved.push(this.download);
  });
  vi.spyOn(toastStore, "show").mockImplementation((toast) => shown.push(toast.message));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("downloadArchive", () => {
  it("asks as the pinned account and saves the file under the given name", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response("zip"));
    configureApi({ fetch });
    expect(await run()).toBe(true);
    const headers = new Headers(fetch.mock.calls[0]?.[1]?.headers);
    expect(headers.get("x-tn-account")).toBe("2");
    expect(headers.get("x-tn-user")).toBe(USER);
    expect(saved).toEqual(["Trip: plan.zip"]);
  });

  it("saves nothing when the download is cut off part-way", async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1]));
        controller.error(new TypeError("terminated"));
      },
    });
    configureApi({ fetch: async () => new Response(body) });
    expect(await run()).toBe(false);
    expect(saved).toEqual([]);
    expect(shown.at(-1)).toContain("Couldn't finish the export");
  });

  it("says when an export is too large", async () => {
    const error = { code: "PAYLOAD_TOO_LARGE", message: "too large", requestId: "r" };
    configureApi({ fetch: async () => Response.json({ error }, { status: 413 }) });
    expect(await run("")).toBe(false);
    expect(shown.at(-1)).toContain("too large for one export");
  });
});
