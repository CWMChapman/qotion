// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { DOC_FRAGMENT } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { setupDom } from "../../test/dom.ts";
import { BlankSlot, isBlankDoc } from "./BlankSlot.tsx";

setupDom();

function docWith(blocks: readonly { type: string; text?: string }[]): Y.Doc {
  const doc = new Y.Doc();
  const group = new Y.XmlElement("blockGroup");
  doc.getXmlFragment(DOC_FRAGMENT).insert(0, [group]);
  for (const { type, text } of blocks) {
    const container = new Y.XmlElement("blockContainer");
    const block = new Y.XmlElement(type);
    if (text !== undefined) block.insert(0, [new Y.XmlText(text)]);
    container.insert(0, [block]);
    group.push([container]);
  }
  return doc;
}

describe("isBlankDoc", () => {
  it.each([
    ["no blocks", new Y.Doc(), true],
    ["an empty paragraph", docWith([{ type: "paragraph" }]), true],
    ["a paragraph whose text was deleted", docWith([{ type: "paragraph", text: "" }]), true],
    ["text", docWith([{ type: "paragraph", text: "hi" }]), false],
    ["two paragraphs", docWith([{ type: "paragraph" }, { type: "paragraph" }]), false],
    ["an empty heading", docWith([{ type: "heading" }]), false],
    ["a block without text", docWith([{ type: "databaseView" }]), false],
  ])("%s", (_name, doc, blank) => {
    expect(isBlankDoc(doc)).toBe(blank);
  });
});

it("goes away with the first character, and needs an editable page", () => {
  const doc = docWith([{ type: "paragraph" }]);
  const slot = (editable: boolean, synced = true) => <BlankSlot doc={doc} editable={editable} isSynced={() => synced} render={() => <button type="button">Start</button>} />;
  const view = render(slot(false));
  expect(screen.queryByText("Start")).toBeNull();
  view.rerender(slot(true, false));
  expect(screen.queryByText("Start")).toBeNull();
  view.rerender(slot(true));
  expect(screen.getByText("Start")).toBeTruthy();
  const paragraph = doc.getXmlFragment(DOC_FRAGMENT).createTreeWalker((node) => node instanceof Y.XmlElement && node.nodeName === "paragraph").next().value;
  act(() => {
    if (paragraph instanceof Y.XmlElement) paragraph.insert(0, [new Y.XmlText("h")]);
  });
  expect(screen.queryByText("Start")).toBeNull();
});
