// @vitest-environment jsdom
import { useBlockNoteEditor } from "@blocknote/react";
import { render, screen } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { setupDom } from "../../test/dom.ts";
import { EditorSurface } from "./EditorSurface.tsx";
import { editorSchema } from "./schema.ts";

setupDom();

// Mantine's color-scheme provider reads matchMedia, which jsdom does not implement.
const originalMatchMedia = window.matchMedia;
beforeAll(() => {
  window.matchMedia = (query: string): MediaQueryList =>
    ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList;
});
afterAll(() => {
  window.matchMedia = originalMatchMedia;
});

describe("EditorSurface", () => {
  it("renders children inside the BlockNote view", () => {
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    render(
      <EditorSurface
        doc={doc}
        awareness={awareness}
        user={{ id: "u1", name: "Ada", color: "#000000" } as never}
        editable={false}
        uploadFile={vi.fn()}
      >
        <p>child-probe</p>
      </EditorSurface>,
    );
    expect(screen.getByText("child-probe")).toBeTruthy();
  });

  it("shows Notion's \"To-do\" placeholder on an empty to-do", () => {
    const doc = new Y.Doc();
    render(<EditorSurface doc={doc} awareness={new Awareness(doc)} user={{ id: "u1", name: "Ada", color: "#000000" } as never} editable={true} uploadFile={vi.fn()} />);
    // BlockNote draws placeholders from a stylesheet it inserts into the document.
    const css = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)).join("\n");
    expect(css).toMatch(/checkListItem[^{]*\{[^}]*To-do/);
  });

  it("undoes removing a databaseView block via yUndo", async () => {
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    let captured: ReturnType<typeof useBlockNoteEditor<typeof editorSchema.blockSchema, typeof editorSchema.inlineContentSchema, typeof editorSchema.styleSchema>> | null = null;
    function Probe() {
      captured = useBlockNoteEditor(editorSchema);
      return null;
    }
    render(
      <EditorSurface
        doc={doc}
        awareness={awareness}
        user={{ id: "u1", name: "Ada", color: "#000000" } as never}
        editable={true}
        uploadFile={vi.fn()}
      >
        <Probe />
      </EditorSurface>,
    );
    expect(captured).not.toBeNull();
    const editor = captured!;
    const first = editor.document[0]!;
    const [inserted] = editor.insertBlocks(
      [{ type: "databaseView", props: { databaseId: "db1", viewId: "v1" } }],
      first,
      "after",
    );
    await new Promise((r) => setTimeout(r, 600));
    editor.removeBlocks([inserted!]);
    expect(editor.document.some((b) => b.type === "databaseView")).toBe(false);
    editor.undo();
    expect(editor.document.some((b) => b.type === "databaseView")).toBe(true);
  });

  it("keeps undo working after the editable prop changes and remounts the view", async () => {
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    let captured: ReturnType<typeof useBlockNoteEditor<typeof editorSchema.blockSchema, typeof editorSchema.inlineContentSchema, typeof editorSchema.styleSchema>> | null = null;
    function Probe() {
      captured = useBlockNoteEditor(editorSchema);
      return null;
    }
    const surface = (editable: boolean) => (
      <EditorSurface
        doc={doc}
        awareness={awareness}
        user={{ id: "u1", name: "Ada", color: "#000000" } as never}
        editable={editable}
        uploadFile={vi.fn()}
      >
        <Probe />
      </EditorSurface>
    );
    const view = render(surface(false));
    view.rerender(surface(true));
    expect(captured).not.toBeNull();
    const editor = captured!;
    const first = editor.document[0]!;
    const [inserted] = editor.insertBlocks(
      [{ type: "databaseView", props: { databaseId: "db1", viewId: "v1" } }],
      first,
      "after",
    );
    await new Promise((r) => setTimeout(r, 600));
    editor.removeBlocks([inserted!]);
    expect(editor.document.some((b) => b.type === "databaseView")).toBe(false);
    editor.undo();
    expect(editor.document.some((b) => b.type === "databaseView")).toBe(true);
  });

  it("redoes after the view remounts, because the undo manager tracks itself again", async () => {
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    let captured: ReturnType<typeof useBlockNoteEditor<typeof editorSchema.blockSchema, typeof editorSchema.inlineContentSchema, typeof editorSchema.styleSchema>> | null = null;
    function Probe() {
      captured = useBlockNoteEditor(editorSchema);
      return null;
    }
    const surface = (editable: boolean) => (
      <EditorSurface
        doc={doc}
        awareness={awareness}
        user={{ id: "u1", name: "Ada", color: "#000000" } as never}
        editable={editable}
        uploadFile={vi.fn()}
      >
        <Probe />
      </EditorSurface>
    );
    const view = render(surface(false));
    view.rerender(surface(true));
    expect(captured).not.toBeNull();
    const editor = captured!;
    const hasDatabaseView = () => editor.document.some((b) => b.type === "databaseView");
    editor.insertBlocks([{ type: "databaseView", props: { databaseId: "db1", viewId: "v1" } }], editor.document[0]!, "after");
    await new Promise((r) => setTimeout(r, 600));
    editor.undo();
    expect(hasDatabaseView()).toBe(false);
    editor.redo();
    expect(hasDatabaseView()).toBe(true);
  });
});
