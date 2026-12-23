// Focus must not fall to the page body when the row that held it leaves the sidebar.

/** Call before removing `from`'s row; the returned function focuses the nearest row that survived. */
export function neighbourFocus(from: HTMLElement): () => void {
  const row = from.closest<HTMLElement>(".sb-row");
  const rows = [...(from.closest(".sidebar")?.querySelectorAll<HTMLElement>(".sb-row") ?? [])];
  const at = row === null ? -1 : rows.indexOf(row);
  if (at === -1) return () => undefined;
  // The rows below first, then the ones above, nearest first.
  const candidates = [...rows.slice(at + 1), ...rows.slice(0, at).reverse()];
  return () => {
    // Two frames: the optimistic removal renders, and the closing menu hands focus back first.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => candidates.find((c) => c.isConnected)?.querySelector<HTMLElement>("a, button")?.focus()),
    );
  };
}
