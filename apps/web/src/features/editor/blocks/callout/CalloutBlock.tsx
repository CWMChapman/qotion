// The `callout` block (doc schema v4): an emoji, rich text and nested blocks on a coloured box.
// Block type and prop names are contract (team-notes-coding §5); do not rename them.
import { createExtension } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { EmojiPicker } from "../../../../common/ui/emoji/EmojiPicker.tsx";
import { applyTurnInto, asOneStep, type AnyEditor } from "../../turnInto.ts";
import { colorExclusivity } from "./colorExclusivity.ts";
import { CALLOUT_ICONS, OPEN_ICON_EVENT } from "./calloutIcon.ts";
import "./CalloutBlock.css";

const DEFAULT_ICON = "💡";
const DEFAULT_BACKGROUND = "gray";

export interface CalloutViewProps {
  icon: string;
  background: string;
  textColor: string;
  editable: boolean;
  onIcon: (icon: string) => void;
  /** Called when the picker opens: a phone's keyboard would cover its sheet. */
  onOpen?: () => void;
  onClose?: () => void;
  contentRef: (node: HTMLElement | null) => void;
}

export function CalloutView({ icon, background, textColor, editable, onIcon, onOpen, onClose, contentRef }: CalloutViewProps): ReactElement {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const empty = icon === "";
  const box = useRef<HTMLDivElement>(null);
  // "Edit icon" in a block menu opens the picker here: a phone has no button once the icon is removed.
  useEffect(() => {
    const node = box.current;
    const open = (): void => {
      onOpen?.();
      setAnchor(node);
    };
    node?.addEventListener(OPEN_ICON_EVENT, open);
    return () => node?.removeEventListener(OPEN_ICON_EVENT, open);
  });
  return (
    <div ref={box} className="callout" data-bg={background} data-fg={textColor}>
      {(!empty || editable) && (
        <button
          type="button"
          className={empty ? "callout__icon callout__icon--add" : "callout__icon"}
          contentEditable={false}
          disabled={!editable}
          aria-label={empty ? "Add callout icon" : `Change callout icon ${icon}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            onOpen?.();
            setAnchor(event.currentTarget);
          }}
        >
          {empty ? "☺" : icon}
        </button>
      )}
      <div className="callout__text" ref={contentRef} />
      {anchor !== null && editable && (
        <EmojiPicker
          label="Choose callout icon"
          anchor={anchor}
          currentIcon={empty ? null : icon}
          onSelect={(next) => onIcon(next ?? "")}
          featured={CALLOUT_ICONS}
          onClose={() => {
            setAnchor(null);
            onClose?.();
          }}
        />
      )}
    </div>
  );
}

/** Backspace at the very start is "Turn into text", with the same colour rules. */
function toParagraph(editor: AnyEditor): boolean {
  const { block } = editor.getTextCursorPosition();
  const { selection } = editor.prosemirrorState;
  if (block.type !== "callout" || !selection.empty || selection.$from.parentOffset !== 0) return false;
  return applyTurnInto(editor, [block], { type: "paragraph" });
}

/** The picker takes the focus; left on <body>, typing is lost and Cmd+Z runs the browser's own undo. */
function refocus(editor: AnyEditor): void {
  if (window.matchMedia("(hover: none)").matches) return;
  requestAnimationFrame(() => {
    if (document.activeElement === document.body) editor.focus();
  });
}

const calloutKeys = createExtension({
  key: "callout-keys",
  prosemirrorPlugins: [colorExclusivity()],
  keyboardShortcuts: { Backspace: ({ editor }) => toParagraph(editor) },
});

export const CalloutBlock = createReactBlockSpec(
  {
    type: "callout",
    propSchema: {
      icon: { default: DEFAULT_ICON },
      backgroundColor: { default: DEFAULT_BACKGROUND },
      textColor: { default: "default" },
    },
    content: "inline",
  },
  {
    // Pasted or Markdown-converted HTML: Notion writes a callout as `<aside>`.
    parse: (element) => (element.tagName === "ASIDE" || element.getAttribute("data-content-type") === "callout" ? {} : undefined),
    render: ({ block, editor, contentRef }) => (
      <CalloutView
        icon={block.props.icon}
        background={block.props.backgroundColor}
        textColor={block.props.textColor}
        editable={editor.isEditable}
        contentRef={contentRef}
        onOpen={() => editor.domElement?.blur()}
        onClose={() => refocus(editor)}
        onIcon={(icon) => asOneStep(editor, () => void editor.updateBlock(block.id, { props: { icon } }))}
      />
    ),
    toExternalHTML: ({ block, contentRef }) => (
      <blockquote>
        <p>
          {block.props.icon === "" ? null : `${block.props.icon} `}
          <span ref={contentRef} />
        </p>
      </blockquote>
    ),
  },
  [calloutKeys],
);
