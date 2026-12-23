// The icon at the start of a Markdown callout (`<aside>`), shared by the Markdown converter and the Notion importer.

const LEADING_EMOJI = /^(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic}|\p{Emoji_Modifier})*)\s*/u;
/** Notion writes a custom or Notion icon as an `<img … />` tag; there is no emoji to keep. */
const LEADING_IMG = /^<img(?:\s+[^\s=/>]+(?:=(?:"[^"]*"|'[^']*'|[^\s>]+))?)*\s*\/?>\s*/i;

/** The callout's icon (an image becomes 💡) and the text after it. Without one, `text` is returned as it came. */
export function splitCalloutIcon(text: string): { icon: string | undefined; text: string } {
  const start = text.trimStart();
  const image = LEADING_IMG.exec(start);
  if (image) return { icon: "💡", text: start.slice(image[0].length) };
  const emoji = LEADING_EMOJI.exec(start);
  if (emoji) return { icon: emoji[1], text: start.slice(emoji[0].length) };
  return { icon: undefined, text };
}
