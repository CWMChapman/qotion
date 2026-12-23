// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useLongPress } from "./useLongPress.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

function setup() {
  const el = document.createElement("div");
  document.body.append(el);
  const onLongPress = vi.fn();
  const onClick = vi.fn();
  document.body.addEventListener("click", onClick);
  const { result, unmount } = renderHook(() => useLongPress({ current: el }, onLongPress));
  const pointer = (type: string, x = 0, pointerType = "touch"): void => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x });
    Object.defineProperty(event, "pointerType", { value: pointerType });
    el.dispatchEvent(event);
  };
  const cleanup = (): void => {
    document.body.removeEventListener("click", onClick);
    unmount();
  };
  return { el, onLongPress, onClick, pointer, result, cleanup };
}

it("fires once after 500ms and swallows only the click that follows", () => {
  const { el, onLongPress, onClick, pointer, result, cleanup } = setup();
  pointer("pointerdown");
  vi.advanceTimersByTime(499);
  expect(onLongPress).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  const preventDefault = vi.fn();
  result.current.onContextMenu({ preventDefault });
  pointer("pointerup");
  expect(preventDefault).toHaveBeenCalled();
  expect(onLongPress).toHaveBeenCalledTimes(1);
  el.click();
  expect(onClick).not.toHaveBeenCalled();
  el.click();
  expect(onClick).toHaveBeenCalledTimes(1);
  cleanup();
});

it("is cancelled by movement over 8px, and leaves the mouse alone", () => {
  const { onLongPress, pointer, result, cleanup } = setup();
  pointer("pointerdown");
  pointer("pointermove", 9);
  vi.advanceTimersByTime(600);
  pointer("pointerdown", 0, "mouse");
  vi.advanceTimersByTime(600);
  const preventDefault = vi.fn();
  result.current.onContextMenu({ preventDefault });
  expect(preventDefault).not.toHaveBeenCalled();
  expect(onLongPress).not.toHaveBeenCalled();
  cleanup();
});
