// Platform test and shortcut hints shared by the page menu and its key handler.
export const IS_MAC = typeof navigator !== "undefined" && navigator.userAgent.includes("Mac");

export const SHORTCUTS = {
  copyLink: IS_MAC ? "⌘L" : "Ctrl+L",
  duplicate: IS_MAC ? "⌘D" : "Ctrl+D",
  moveTo: IS_MAC ? "⌘⇧P" : "Ctrl+Shift+P",
} as const;
