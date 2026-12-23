import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as Y from "yjs";
import { blocksToYDoc, yDocToBlocks, type ServerPartialBlock } from "../blocks/convert.ts";
import { blocksToMarkdown } from "../markdown/convert.ts";

interface GoldenSpec {
  readonly name: string;
  readonly blocks: ServerPartialBlock[];
}

function makeNestedList(depth: number): ServerPartialBlock {
  let node: ServerPartialBlock = {
    id: `nest-${depth}`,
    type: "bulletListItem",
    content: [{ type: "text", text: `level ${depth}`, styles: {} }],
  };
  for (let i = depth - 1; i >= 1; i -= 1) {
    node = {
      id: `nest-${i}`,
      type: "bulletListItem",
      content: [{ type: "text", text: `level ${i}`, styles: {} }],
      children: [node],
    };
  }
  return node;
}

const GOLDEN_SPECS: readonly GoldenSpec[] = [
  {
    name: "basic",
    blocks: [
      { id: "b-h1", type: "heading", props: { level: 1 }, content: "Title" },
      {
        id: "b-p1",
        type: "paragraph",
        content: [
          { type: "text", text: "Hello ", styles: {} },
          { type: "text", text: "bold", styles: { bold: true } },
          { type: "text", text: " ", styles: {} },
          { type: "link", href: "https://example.com", content: "site" },
        ],
      },
      { id: "b-q1", type: "quote", content: "A quote" },
      { id: "b-code1", type: "codeBlock", props: { language: "ts" }, content: "const x = 1;" },
      { id: "b-div1", type: "divider" },
    ],
  },
  {
    name: "lists+checklist",
    blocks: [
      {
        id: "l-b1",
        type: "bulletListItem",
        content: "Parent bullet",
        children: [{ id: "l-b2", type: "bulletListItem", content: "Child bullet" }],
      },
      { id: "l-n1", type: "numberedListItem", content: "First item" },
      { id: "l-c1", type: "checkListItem", props: { checked: true }, content: "Done" },
      { id: "l-c2", type: "checkListItem", props: { checked: false }, content: "Todo" },
      { id: "l-t1", type: "toggleListItem", content: "Toggle" },
    ],
  },
  {
    name: "image",
    blocks: [
      {
        id: "img-1",
        type: "image",
        props: {
          url: "/api/v1/files/01950000-0000-7000-8000-000000000010",
          caption: "Architecture diagram",
          previewWidth: 640,
        },
      },
    ],
  },
  {
    name: "databaseView",
    blocks: [
      {
        id: "dbv-1",
        type: "databaseView",
        props: {
          databaseId: "01950000-0000-7000-8000-000000000020",
          viewId: "01950000-0000-7000-8000-000000000021",
        },
      },
    ],
  },
  {
    name: "callout",
    blocks: [
      { id: "c-1", type: "callout", content: "Default callout" },
      {
        id: "c-2",
        type: "callout",
        props: { icon: "", backgroundColor: "red", textColor: "default" },
        content: [{ type: "text", text: "No icon", styles: { bold: true } }],
        children: [{ id: "c-3", type: "paragraph", content: "Nested" }],
      },
    ],
  },
  {
    name: "mention",
    blocks: [
      {
        id: "m-1",
        type: "paragraph",
        content: [
          { type: "text", text: "Assigned to ", styles: {} },
          { type: "mention", props: { userId: "01950000-0000-7000-8000-000000000001" } },
        ],
      },
    ],
  },
  {
    name: "pageMention",
    blocks: [
      {
        id: "pm-1",
        type: "paragraph",
        content: [
          { type: "text", text: "See ", styles: {} },
          { type: "pageMention", props: { pageId: "01950000-0000-7000-8000-000000000002" } },
        ],
      },
    ],
  },
  {
    name: "dateMention",
    blocks: [
      {
        id: "dm-1",
        type: "paragraph",
        content: [
          { type: "text", text: "Due ", styles: {} },
          { type: "dateMention", props: { date: "2026-03-05" } },
        ],
      },
    ],
  },
  {
    name: "hostile-javascript-link",
    blocks: [
      {
        id: "h-js-1",
        type: "paragraph",
        content: [
          { type: "link", href: "javascript:alert(1)", content: "Click me" },
        ],
      },
    ],
  },
  {
    name: "hostile-raw-html",
    blocks: [
      {
        id: "h-html-1",
        type: "paragraph",
        content: "<script>alert(1)</script><img src=x onerror=alert(1)>",
      },
    ],
  },
  {
    name: "hostile-foreign-http-image",
    blocks: [
      {
        id: "h-http-1",
        type: "image",
        props: {
          url: "http://evil.example/tracker.png",
          caption: "Tracker",
        },
      },
    ],
  },
  {
    name: "hostile-data-url",
    blocks: [
      {
        id: "h-data-1",
        type: "image",
        props: {
          url: "data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+",
          caption: "Data image",
        },
      },
      {
        id: "h-data-2",
        type: "paragraph",
        content: [{ type: "link", href: "data:text/html,<script>alert(1)</script>", content: "Data link" }],
      },
    ],
  },
  {
    name: "hostile-deep-nesting",
    blocks: [makeNestedList(60)],
  },
];

async function generateAll(): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url));
  const casesDir = join(here, "cases");
  await mkdir(casesDir, { recursive: true });

  for (const spec of GOLDEN_SPECS) {
    const ydoc = blocksToYDoc(spec.blocks);
    const update = Buffer.from(Y.encodeStateAsUpdate(ydoc)).toString("base64");
    const blocks = yDocToBlocks(ydoc);
    const markdown = await blocksToMarkdown(blocks);
    const payload = JSON.stringify({ update, blocks, markdown }, null, 2) + "\n";
    await writeFile(join(casesDir, `${spec.name}.json`), payload, "utf8");
  }
}

await generateAll();
