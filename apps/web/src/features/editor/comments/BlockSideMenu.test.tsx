// @vitest-environment jsdom
import { SideMenuExtension } from "@blocknote/core/extensions";
import { SideMenuController, useBlockNoteEditor } from "@blocknote/react";
import { UserId } from "@tn/core/contracts";
import { render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { describe, expect, it } from "vitest";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { setupDom } from "../../../test/dom.ts";
import { awarenessUser } from "../collab/user.ts";
import { EditorSurface } from "../EditorSurface.tsx";
import { editorSchema } from "../schema.ts";
import { blockSideMenu } from "./BlockSideMenu.tsx";

setupDom();

// Mantine reads matchMedia for the colour scheme; jsdom does not implement it.
window.matchMedia ??= (query: string): MediaQueryList =>
  ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList;

const USER = UserId.parse("01950000-0000-7000-8000-00000000000a");

/** Opens the side menu on the first block, as a pointer hover would. */
function OpenSideMenu(): null {
  const editor = useBlockNoteEditor(editorSchema);
  useEffect(() => {
    const ext = editor.getExtension(SideMenuExtension);
    const block = editor.document[0];
    if (ext === undefined || block === undefined) throw new Error("side menu extension or block missing");
    ext.store.setState({ show: true, referencePos: new DOMRect(0, 0, 0, 0), block });
  }, [editor]);
  return null;
}

describe("block side menu", () => {
  it("shows only the add-block and drag-handle buttons, the handle titled for drag and click", async () => {
    const doc = new Y.Doc();
    render(
      <EditorSurface
        doc={doc}
        awareness={new Awareness(doc)}
        user={awarenessUser(USER, "Ada")}
        editable
        uploadFile={async () => "/api/v1/files/x"}
      >
        <SideMenuController sideMenu={blockSideMenu()} />
        <OpenSideMenu />
      </EditorSurface>,
    );
    expect(await screen.findByTitle(/Drag to move/)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Comment" })).toBeNull();
    expect(document.querySelectorAll(".bn-side-menu button").length).toBe(2);
  });
});
