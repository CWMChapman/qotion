/// <reference lib="dom" />
import {
  BlockNoteSchema,
  createBlockSpec,
  createInlineContentSpec,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  defaultStyleSpecs,
} from "@blocknote/core";
import { getDocument } from "@blocknote/server-util/dom";

const serverDocument = getDocument();

const databaseViewSpec = createBlockSpec(
  {
    type: "databaseView",
    propSchema: {
      databaseId: { default: "" },
      viewId: { default: "" },
    },
    content: "none",
  },
  {
    render(block) {
      const dom = serverDocument.createElement("div");
      dom.setAttribute("data-content-type", "databaseView");
      dom.setAttribute("data-database-id", block.props.databaseId);
      dom.setAttribute("data-view-id", block.props.viewId);
      return { dom };
    },
  },
);

const calloutSpec = createBlockSpec(
  {
    type: "callout",
    propSchema: {
      icon: { default: "💡" },
      backgroundColor: { default: "gray" },
      textColor: { default: "default" },
    },
    content: "inline",
  },
  {
    parse: (element) => (element.tagName === "ASIDE" || element.getAttribute("data-content-type") === "callout" ? {} : undefined),
    render() {
      const dom = serverDocument.createElement("div");
      dom.setAttribute("data-content-type", "callout");
      const contentDOM = serverDocument.createElement("p");
      dom.appendChild(contentDOM);
      return { dom, contentDOM };
    },
    // Markdown export: `> 💡 text`.
    toExternalHTML(block) {
      const dom = serverDocument.createElement("blockquote");
      const line = serverDocument.createElement("p");
      if (block.props.icon !== "") line.appendChild(serverDocument.createTextNode(`${block.props.icon} `));
      const contentDOM = serverDocument.createElement("span");
      line.appendChild(contentDOM);
      dom.appendChild(line);
      return { dom, contentDOM };
    },
  },
);

const mentionSpec = createInlineContentSpec(
  {
    type: "mention",
    propSchema: {
      userId: { default: "" },
    },
    content: "none",
  },
  {
    render(inlineContent) {
      const dom = serverDocument.createElement("span");
      dom.setAttribute("data-inline-content-type", "mention");
      dom.setAttribute("data-user-id", inlineContent.props.userId);
      dom.textContent = `@${inlineContent.props.userId}`;
      return { dom };
    },
  },
);

const pageMentionSpec = createInlineContentSpec(
  {
    type: "pageMention",
    propSchema: {
      pageId: { default: "" },
    },
    content: "none",
  },
  {
    render(inlineContent) {
      const dom = serverDocument.createElement("span");
      dom.setAttribute("data-inline-content-type", "pageMention");
      dom.setAttribute("data-page-id", inlineContent.props.pageId);
      // No title lookup here: exports and Markdown show a neutral label.
      dom.textContent = "@page";
      return { dom };
    },
  },
);

const dateMentionSpec = createInlineContentSpec(
  {
    type: "dateMention",
    propSchema: {
      date: { default: "" },
    },
    content: "none",
  },
  {
    render(inlineContent) {
      const dom = serverDocument.createElement("span");
      dom.setAttribute("data-inline-content-type", "dateMention");
      dom.setAttribute("data-date", inlineContent.props.date);
      dom.textContent = `@${inlineContent.props.date}`;
      return { dom };
    },
  },
);

export const serverDocSchema = BlockNoteSchema.create({
  blockSpecs: {
    paragraph: defaultBlockSpecs.paragraph,
    heading: defaultBlockSpecs.heading,
    quote: defaultBlockSpecs.quote,
    bulletListItem: defaultBlockSpecs.bulletListItem,
    numberedListItem: defaultBlockSpecs.numberedListItem,
    checkListItem: defaultBlockSpecs.checkListItem,
    toggleListItem: defaultBlockSpecs.toggleListItem,
    codeBlock: defaultBlockSpecs.codeBlock,
    divider: defaultBlockSpecs.divider,
    table: defaultBlockSpecs.table,
    image: defaultBlockSpecs.image,
    file: defaultBlockSpecs.file,
    databaseView: databaseViewSpec(),
    callout: calloutSpec(),
  },
  inlineContentSpecs: {
    text: defaultInlineContentSpecs.text,
    link: defaultInlineContentSpecs.link,
    mention: mentionSpec,
    pageMention: pageMentionSpec,
    dateMention: dateMentionSpec,
  },
  styleSpecs: defaultStyleSpecs,
});

export { serverDocument };
