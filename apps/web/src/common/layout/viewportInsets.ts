/** Smaller insets are browser chrome, not a keyboard. */
const KEYBOARD_MIN_PX = 80;

/**
 * Tracks the visual viewport on `<html>`: `--kb-inset` is the on-screen keyboard height and
 * `--vvh` the visible height, both in px, and sets `data-kb-open` while the keyboard is up. Returns a cleanup; a no-op without `visualViewport`.
 */
export function startViewportInsets(win: Window): () => void {
  const viewport = win.visualViewport;
  if (!viewport) return () => {};

  let lastInset: number | undefined;
  let lastHeight: number | undefined;
  // A root custom property write restyles the whole document, and `scroll` fires every frame.
  const update = (): void => {
    // Scaled back to layout px, so a pinch zoom does not read as a keyboard.
    // `clientHeight` shrinks with the keyboard under `resizes-content`, so it is never counted twice.
    const root = win.document.documentElement;
    const covered = root.clientHeight - (viewport.height + viewport.offsetTop) * viewport.scale;
    const inset = Math.round(Math.max(0, covered));
    const { style } = root;
    if (inset !== lastInset) {
      lastInset = inset;
      style.setProperty("--kb-inset", `${inset}px`);
      root.toggleAttribute("data-kb-open", inset > KEYBOARD_MIN_PX);
    }
    if (viewport.height !== lastHeight) {
      lastHeight = viewport.height;
      style.setProperty("--vvh", `${viewport.height}px`);
    }
  };

  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  win.addEventListener("resize", update);
  update();

  return () => {
    viewport.removeEventListener("resize", update);
    viewport.removeEventListener("scroll", update);
    win.removeEventListener("resize", update);
  };
}
