export function pageClassesFor(prefs: { fullWidth: boolean; smallText: boolean; hasCover?: boolean }): string {
  return [
    "page",
    "mode-full",
    prefs.fullWidth ? "page--full-width" : "",
    prefs.smallText ? "page--small-text" : "",
    prefs.hasCover === true ? "page--has-cover" : "",
  ]
    .filter(Boolean)
    .join(" ");
}
