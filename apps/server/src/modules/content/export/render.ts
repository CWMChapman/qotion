import type { UserId } from "@tn/core/contracts";
import type { ScopedRead } from "../../../db/scoped.ts";
import { extractFileIds } from "../docs/derive/derive-blocks.ts";
import { fileIdFromUrl } from "../docs/derive/block-text.ts";
import { readBodyBlocks, taggedMarkdown, type MarkdownTags } from "../docs/export/tags.ts";
import type { Attachments } from "./attachments.ts";
import { relativeLink } from "./paths.ts";
import type { ExportNode, ExportPlan } from "./plan.ts";

export type RenderContext = {
  read: ScopedRead;
  plan: ExportPlan;
  attachments: Attachments;
  people: ReadonlyMap<UserId, string>;
};

const escapeText = (text: string): string => text.replace(/[\\`*_[\]<>|]/g, "\\$&").replace(/\s+/g, " ");
const titleOf = (node: ExportNode): string => (node.title.trim() === "" ? "Untitled" : node.title);

export function mdLink(label: string, from: string, to: string): string {
  return `[${escapeText(label)}](${relativeLink(from, to)})`;
}

/** Links that work inside the unpacked folder: to the other pages, the CSV files and the attachments. */
function archiveTags(o: RenderContext, from: string): MarkdownTags {
  const people: ReadonlyMap<string, string> = o.people;
  const fileAt = (url: string) => {
    const id = fileIdFromUrl(url);
    return id === null ? null : o.attachments.get(id);
  };
  return {
    page(pageId) {
      const node = o.plan.byId.get(pageId);
      return node === undefined ? "*(a page outside this export)*" : mdLink(titleOf(node), from, `${node.path}.md`);
    },
    date: (isoDay) => isoDay,
    person: (userId) => `@${escapeText(people.get(userId) ?? "Unknown user")}`,
    database(databaseId) {
      const node = o.plan.byId.get(databaseId);
      return node === undefined ? "*(a database outside this export)*" : mdLink(`${titleOf(node)} (database)`, from, `${node.path}.csv`);
    },
    file(url, name) {
      const file = fileAt(url);
      return file === null ? `*(${escapeText(name)}: file not available)*` : mdLink(name === "" ? file.name : name, from, file.path);
    },
    imageUrl(url) {
      const file = fileAt(url);
      return file === null ? url : relativeLink(from, file.path);
    },
  };
}

/** One page as Markdown: its title, `intro` lines (a row's properties, a database's description) and its body. */
export async function renderPage(o: RenderContext, node: ExportNode, intro: readonly string[]): Promise<string> {
  const blocks = await readBodyBlocks(o.read, node.id);
  await o.attachments.add(extractFileIds(blocks));
  const body = blocks.length === 0 ? "" : await taggedMarkdown(blocks, archiveTags(o, `${node.path}.md`));
  const parts = [`# ${escapeText(titleOf(node))}`, intro.join("\n"), body.trim()];
  return `${parts.filter((part) => part !== "").join("\n\n")}\n`;
}

/** One property of a row; a web address stays clickable, other text is escaped. */
export function propertyLine(name: string, value: { text: string } | { markdown: string }): string {
  let shown: string;
  if ("markdown" in value) shown = value.markdown;
  else shown = /^https?:\/\/[^\s<>]+$/i.test(value.text) ? `<${value.text}>` : escapeText(value.text);
  return `- **${escapeText(name)}:** ${shown}`;
}
