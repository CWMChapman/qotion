// The callout's icon choices, and the way a block menu opens its picker (CalloutView listens for the event).
export const OPEN_ICON_EVENT = "tn:callout-icon";

/** Shown first in the picker, as in Notion's "Callout" section. Ten per row. */
export const CALLOUT_ICONS = {
  title: "Callout",
  icons: ["💡", "👉", "👈", "🔑", "⚠️", "🔥", "📌", "✅", "❗", "❓", "ℹ️", "📝", "📣", "🚨", "⭐", "🎯", "🚀", "🔒", "🛑", "💬"],
};

export function openCalloutIcon(editor: { domElement?: HTMLElement | undefined }, blockId: string): void {
  const block = `[data-node-type="blockContainer"][data-id="${CSS.escape(blockId)}"]`;
  editor.domElement?.querySelector(`${block} .callout`)?.dispatchEvent(new CustomEvent(OPEN_ICON_EVENT));
}
