// @vitest-environment jsdom
import { BlockNoteEditor } from "@blocknote/core";
import { blocksToYXmlFragment } from "@blocknote/core/yjs";
import { DOC_FRAGMENT, UserId } from "@tn/core/contracts";
import { render, waitFor, fireEvent } from "@testing-library/react";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { awarenessUser } from "./collab/user.ts";
import { EditorSurface } from "./EditorSurface.tsx";
import { BLOCKED_MEDIA_URL, appPath, isRenderableHref, resolveFileUrl } from "./links.ts";
import { editorSchema } from "./schema.ts";

setupDom();

// jsdom has no matchMedia; Mantine reads it for the colour scheme.
window.matchMedia ??= (query: string): MediaQueryList =>
  ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList;

const USER = UserId.parse("01950000-0000-7000-8000-00000000000a");

/** A peer's document holding content the server would never store; applied below as a remote update. */
function hostileUpdate(): Uint8Array {
  const peer = new Y.Doc();
  const headless = BlockNoteEditor.create({ schema: editorSchema });
  const blocks = [
    {
      type: "paragraph",
      content: [
        { type: "link", href: "javascript:alert(1)", content: "js" },
        { type: "text", text: " ", styles: {} },
        { type: "link", href: "data:text/html,<b>x</b>", content: "data" },
        { type: "text", text: " ", styles: {} },
        { type: "link", href: "https://example.com/ok", content: "ok" },
      ],
    },
    { type: "image", props: { url: "http://attacker/pixel", showPreview: true } },
  ];
  blocksToYXmlFragment(headless, blocks as never, peer.getXmlFragment(DOC_FRAGMENT));
  return Y.encodeStateAsUpdate(peer);
}

describe("render allowlist", () => {
  it("renders no javascript:/data: href and no http:/data: img src for remote content", async () => {
    const doc = new Y.Doc();
    const { container } = render(
      <EditorSurface
        doc={doc}
        awareness={new Awareness(doc)}
        user={awarenessUser(USER, "Ada")}
        editable
        uploadFile={async () => "/api/v1/files/x"}
      />,
    );

    Y.applyUpdate(doc, hostileUpdate(), "remote");

    await waitFor(() => {
      expect(container.querySelectorAll("a").length).toBeGreaterThanOrEqual(3);
      expect(container.querySelector("img")).not.toBeNull();
    });
    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "");
    expect(hrefs.filter((h) => /^(javascript|data):/i.test(h))).toEqual([]);
    expect(hrefs).toContain("https://example.com/ok");
    const srcs = [...container.querySelectorAll("img")].map((img) => img.getAttribute("src") ?? "");
    expect(srcs.filter((s) => /^(http|data):/i.test(s))).toEqual([]);
  });

  it("prevents middle-click and click on a disallowed link but not on an allowed one", async () => {
    const doc = new Y.Doc();
    const { container } = render(
      <EditorSurface doc={doc} awareness={new Awareness(doc)} user={awarenessUser(USER, "Ada")} editable uploadFile={async () => ""} />,
    );
    Y.applyUpdate(doc, hostileUpdate(), "remote");
    await waitFor(() => expect(container.querySelectorAll("a").length).toBeGreaterThanOrEqual(3));
    const anchors = [...container.querySelectorAll("a")];
    const bad = anchors.find((a) => (a.getAttribute("href") ?? "") === "") as HTMLAnchorElement;
    const good = anchors.find((a) => a.getAttribute("href") === "https://example.com/ok") as HTMLAnchorElement;

    // fireEvent returns false when a listener called preventDefault.
    const opened = vi.spyOn(window, "open").mockReturnValue(null);
    expect(fireEvent(bad, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }))).toBe(false);
    expect(fireEvent.click(bad)).toBe(false);
    expect(fireEvent.keyDown(bad, { key: "Enter" })).toBe(false);
    expect(opened).not.toHaveBeenCalled();
    // An allowed link is not blocked: the opener takes the middle-click and opens it in a new tab.
    fireEvent(good, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    expect(opened).toHaveBeenCalledExactlyOnceWith("https://example.com/ok", "_blank", "noopener,noreferrer");
    opened.mockRestore();
  });
});

describe("link helpers", () => {
  it.each([
    ["https://example.com", true],
    ["mailto:a@b.co", true],
    ["javascript:alert(1)", false],
    ["data:text/html,x", false],
    [" javascript:alert(1)", false],
  ])("isRenderableHref(%s) = %s", (href, expected) => {
    expect(isRenderableHref(href)).toBe(expected);
  });

  it("resolveFileUrl passes allowed media and replaces the rest", async () => {
    await expect(resolveFileUrl("https://cdn.example/a.png")).resolves.toBe("https://cdn.example/a.png");
    await expect(resolveFileUrl("http://attacker/pixel")).resolves.toBe(BLOCKED_MEDIA_URL);
    await expect(resolveFileUrl("data:image/png;base64,AA")).resolves.toBe(BLOCKED_MEDIA_URL);
  });
});

describe("resolveFileUrl on an empty block", () => {
  it("returns null so no src is set", () => {
    expect(resolveFileUrl("")).toBeNull();
  });
});

describe("appPath", () => {
  const origin = "https://notes.test";
  it.each([
    ["https://notes.test/u/0/w/a/p/x?v=1#block-2", "/u/0/w/a/p/x?v=1#block-2"],
    ["/u/0/w/a/p/x", "/u/0/w/a/p/x"],
    ["https://notes.test/api/v1/files/f", null],
    ["https://example.org/u/0/w/a/p/x", null],
    ["mailto:a@b.co", null],
  ])("appPath(%s) = %s", (href, expected) => {
    expect(appPath(href, origin)).toBe(expected);
  });
});
