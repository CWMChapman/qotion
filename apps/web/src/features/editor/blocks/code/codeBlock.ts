// BlockNote's code block plus Notion's header: a language picker, a Copy button and syntax colouring. The block's type
// and `language` prop are stored data (team-notes-coding §5) and are unchanged.
import { createExtension, defaultBlockSpecs } from "@blocknote/core";
import { copyText } from "../../../../common/clipboard/copyText.ts";
import { toastStore } from "../../../../common/ui/index.ts";
import { asOneStep, type AnyEditor } from "../../turnInto.ts";
import { codeHighlightPlugin } from "./highlight.ts";
import { CODE_LANGUAGES, findLanguage } from "./languages.ts";
import "./CodeBlock.css";

const COPIED_MS = 1500;

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("BlockNote's code block has no render");
  return value;
}

/** The block's text from the document, not the DOM (which also holds other people's caret labels). */
export function codeText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part: unknown) => (typeof part === "object" && part !== null && "text" in part ? String(part.text) : "")).join("");
}

function languagePicker(stored: string, isEditable: () => boolean, onPick: (language: string) => void): HTMLSelectElement {
  const select = document.createElement("select");
  select.className = "code-block__language";
  select.setAttribute("aria-label", "Code language");
  const known = findLanguage(stored);
  for (const { id, name } of CODE_LANGUAGES) select.add(new Option(name, id));
  if (known === undefined) select.add(new Option(stored, stored));
  const shown = known?.id ?? stored;
  select.value = shown;
  select.disabled = !isEditable();
  // A refused pick must not stay on screen while the document keeps the old language.
  select.addEventListener("change", () => (isEditable() ? onPick(select.value) : void (select.value = shown)));
  return select;
}

function copyButton(read: () => string): { button: HTMLButtonElement; dispose: () => void } {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "code-block__copy";
  button.textContent = "Copy";
  let timer: number | undefined;
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", () => {
    void copyText(read()).then((copied) => {
      if (!copied) return void toastStore.show({ message: "Couldn't copy the code" });
      button.textContent = "Copied";
      window.clearTimeout(timer);
      timer = window.setTimeout(() => (button.textContent = "Copy"), COPIED_MS);
    });
  });
  return { button, dispose: () => window.clearTimeout(timer) };
}

const base = defaultBlockSpecs.codeBlock;
const baseRender = required(base.implementation.render);

const render: typeof baseRender = function (this: ThisParameterType<typeof baseRender>, block, editor) {
  const view = baseRender.call(this, block, editor);
  const { dom, contentDOM } = view;
  if (!(dom instanceof HTMLElement)) return view;
  const target: AnyEditor = editor;
  const bar = document.createElement("div");
  bar.className = "code-block__bar";
  bar.contentEditable = "false";
  const picker = languagePicker(
    block.props.language,
    () => target.isEditable,
    (language) => asOneStep(target, () => void target.updateBlock(block.id, { props: { language } })),
  );
  const copy = copyButton(() => codeText(target.getBlock(block.id)?.content));
  bar.append(picker, copy.button);
  dom.prepend(bar);
  return {
    ...view,
    // The header is ours: its events and label changes must not reach the editor or redraw the block.
    stopEvent: (event: Event) => event.target instanceof Node && bar.contains(event.target),
    ignoreMutation: (mutation: { type: string; target: Node }) => mutation.type !== "selection" && contentDOM?.contains(mutation.target) !== true,
    destroy: () => {
      copy.dispose();
      view.destroy?.();
    },
  };
};

const highlighting = createExtension(() => ({ key: "code-block-highlight", prosemirrorPlugins: [codeHighlightPlugin()] }));

export const codeBlock = {
  ...base,
  implementation: { ...base.implementation, render },
  extensions: [...(base.extensions ?? []), highlighting()],
};
