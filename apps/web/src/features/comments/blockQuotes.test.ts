// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { setupDom } from "../../test/dom.ts";
import type { Thread } from "@tn/core/contracts";
import { threadQuotes, useThreadQuotes } from "./blockQuotes.ts";

setupDom();
afterEach(() => {
  document.body.innerHTML = "";
});

const block = (id: string, text: string) => `<div data-node-type="blockContainer" data-id="${id}"><p class="bn-inline-content">${text}</p></div>`;

const onBlock = (blockId: string) => ({ id: blockId, blockId, anchor: { v: 1, kind: "block", blockId } }) as unknown as Thread;

describe("useThreadQuotes", () => {
  it("reports a block as missing only once the editor shows content", async () => {
    document.body.innerHTML = `<div class="page-body"><div class="bn-editor">${block("initialBlockId", "")}</div></div>`;
    const threads = [onBlock("kept"), onBlock("gone")];
    const { result } = renderHook(() => useThreadQuotes(threads));
    expect([...result.current.blockDeleted]).toEqual([]);
    document.querySelector(".bn-editor")!.innerHTML = block("kept", "Still here");
    await waitFor(() => expect(result.current.quotes).toEqual({ kept: "Still here" }));
    expect([...result.current.blockDeleted]).toEqual(["gone"]);
  });
});

describe("threadQuotes", () => {
  const thread = (id: string, anchor: object) => ({ id, blockId: "b", anchor }) as unknown as Thread;

  it("shows a range's stored quote and a block's live text, and flags a deleted block without one", () => {
    const rel = { fmt: "y13", b64: "AAAA" };
    const range = thread("r", { v: 1, kind: "range", blockId: "gone", quote: "hi \uFFFC there ", start: rel, end: rel });
    const found = threadQuotes([range, onBlock("kept"), onBlock("gone")], { quotes: { kept: "Live" }, missing: ["gone"] });
    expect(found.quotes).toEqual({ r: "hi @… there ", kept: "Live" });
    expect([...found.blockDeleted]).toEqual(["gone"]);
  });

  it("reads a rendered block's text with mentions hidden and remote cursors left out", async () => {
    const html = 'Ask <span data-inline-content-type="mention">@Ada</span><br>now<span class="ProseMirror-widget">Bo</span>';
    document.body.innerHTML = `<div class="page-body"><div class="bn-editor">${block("b", html)}</div></div>`;
    const threads = [onBlock("b")];
    const { result } = renderHook(() => useThreadQuotes(threads));
    await waitFor(() => expect(result.current.quotes).toEqual({ b: "Ask @… now" }));
  });
});
