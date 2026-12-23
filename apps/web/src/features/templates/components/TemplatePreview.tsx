import type { ReactElement } from "react";
import type { PageTemplate, PageTemplateBlock } from "@tn/core/contracts";
import { CheckMark, CoverImage, IconPage } from "../../../common/ui/index.ts";
import { PreviewDatabase } from "./PreviewDatabase.tsx";
import "./TemplatePreview.css";

function Heading({ level, text }: { level: number; text: string }): ReactElement {
  // Below the gallery's own h2 and the page title's h3.
  if (level === 1) return <h4 className="template-preview__h1">{text}</h4>;
  return level === 2 ? <h4 className="template-preview__h2">{text}</h4> : <h5 className="template-preview__h3">{text}</h5>;
}

function Todo({ text, checked }: { text: string; checked: boolean }): ReactElement {
  return (
    <p className={checked ? "template-preview__todo template-preview__todo--done" : "template-preview__todo"}>
      <span className={checked ? "template-chip__box template-chip__box--on" : "template-chip__box"}>{checked && <CheckMark />}</span>
      {text}
    </p>
  );
}

type TextKind = keyof typeof TEXT_CLASS;
const TEXT_CLASS = {
  text: "template-preview__text",
  bullet: "template-preview__item",
  numbered: "template-preview__item template-preview__item--numbered",
};

/** Everything but the plain text blocks. */
function RichBlock({ block }: { block: Exclude<PageTemplateBlock, { kind: TextKind }> }): ReactElement | null {
  switch (block.kind) {
    case "heading":
      return <Heading level={block.level} text={block.text} />;
    case "todo":
      return <Todo {...block} />;
    case "callout":
      return (
        <p className={`template-preview__callout template-chip--${block.color}`}>
          <span aria-hidden="true">{block.icon}</span>
          <span>{block.text}</span>
        </p>
      );
    case "divider":
      return <hr className="template-preview__divider" />;
    case "page":
      return <p className="template-preview__page">{block.icon === null ? <IconPage size={18} /> : <span aria-hidden="true">{block.icon}</span>}<span>{block.title}</span></p>;
    case "database":
      return <PreviewDatabase block={block} />;
    case "unknown":
      return null;
  }
}

function Block({ block }: { block: PageTemplateBlock }): ReactElement {
  if (block.kind === "text" || block.kind === "bullet" || block.kind === "numbered") return <p className={TEXT_CLASS[block.kind]}>{block.text}</p>;
  return <RichBlock block={block} />;
}

/** The page a template makes, drawn from data; nothing in it can be used yet. */
export function TemplatePreview({ template }: { template: PageTemplate }): ReactElement {
  return (
    <article className="template-preview">
      {template.cover !== null && <div className="template-preview__cover"><CoverImage cover={template.cover} /></div>}
      <div className={template.cover === null ? "template-preview__body" : "template-preview__body template-preview__body--covered"}>
        <span className="template-preview__icon" aria-hidden="true">{template.icon}</span>
        <h3 className="template-preview__title">{template.title}</h3>
        {template.preview.map((block, i) => <Block key={i} block={block} />)}
      </div>
    </article>
  );
}
