// @vitest-environment jsdom
import type { KeyboardEvent } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EDITOR_MAX_WAIT_MS, EDITOR_WAIT_MS, handleTitleKeyDown, handleTitlePaste, singleLine } from "./titleKeys.ts";

function setup(): { title: HTMLTextAreaElement; body: Element } {
  document.body.innerHTML = '<div class="page"><textarea>Title</textarea><div class="page-body"></div></div>';
  return { title: document.querySelector("textarea")!, body: document.querySelector(".page-body")! };
}

function press(title: HTMLTextAreaElement, key: string, insert: (text: string) => void): boolean {
  let prevented = false;
  const event = {
    key,
    currentTarget: title,
    nativeEvent: { isComposing: false },
    preventDefault: () => (prevented = true),
  } as unknown as KeyboardEvent<HTMLTextAreaElement>;
  handleTitleKeyDown(event, insert);
  return prevented;
}

afterEach(() => vi.useRealTimers());

describe("title keys while the editor loads", () => {
  it("buffers what is typed after Enter and inserts it when the editor appears", async () => {
    const { title, body } = setup();
    const insert = vi.fn();
    for (const key of ["Enter", "h", "i", "x", "Backspace"]) expect(press(title, key, insert)).toBe(true);
    body.innerHTML = '<div contenteditable="true"><p class="bn-inline-content"></p></div>';
    await vi.waitFor(() => expect(insert).toHaveBeenCalledWith("hi"));
    expect(title.value).toBe("Title");
    expect(press(title, "a", insert)).toBe(false);
  });

  it("keeps buffering while the editor is mounted out of sight", async () => {
    const { title, body } = setup();
    const insert = vi.fn();
    body.innerHTML = '<div style="visibility: hidden"><div contenteditable="true"></div></div>';
    for (const key of ["Enter", "h", "i"]) expect(press(title, key, insert)).toBe(true);
    expect(insert).not.toHaveBeenCalled();
    const hold = body.firstElementChild as HTMLElement;
    hold.style.visibility = "";
    hold.className = "shown";
    await vi.waitFor(() => expect(insert).toHaveBeenCalledWith("hi"));
  });

  it("gives the text back to the title when the editor never appears", () => {
    vi.useFakeTimers();
    const { title } = setup();
    for (const key of ["Enter", " ", "o", "k"]) press(title, key, vi.fn());
    vi.advanceTimersByTime(EDITOR_WAIT_MS);
    expect(title.value).toBe("Title ok");
  });

  it("keeps buffering past the wait while the editor is still on its way", async () => {
    vi.useFakeTimers();
    const { title, body } = setup();
    const insert = vi.fn();
    body.innerHTML = '<div class="editor-skeleton"></div>';
    for (const key of ["Enter", "h"]) press(title, key, insert);
    vi.advanceTimersByTime(EDITOR_WAIT_MS * 3);
    expect(press(title, "i", insert)).toBe(true);
    expect(title.value).toBe("Title");
    body.innerHTML = '<div contenteditable="true"></div>';
    await vi.waitFor(() => expect(insert).toHaveBeenCalledWith("hi"));
  });

  it("gives the text back on the next tick once the skeleton goes without an editor", () => {
    vi.useFakeTimers();
    const { title, body } = setup();
    body.innerHTML = '<div class="editor-skeleton"></div>';
    for (const key of ["Enter", "h", "i"]) press(title, key, vi.fn());
    vi.advanceTimersByTime(EDITOR_WAIT_MS);
    body.innerHTML = "";
    expect(title.value).toBe("Title");
    vi.advanceTimersByTime(EDITOR_WAIT_MS);
    expect(title.value).toBe("Titlehi");
  });

  it("gives the text back after the overall cap even if the skeleton stays", () => {
    vi.useFakeTimers();
    const { title, body } = setup();
    body.innerHTML = '<div class="editor-skeleton"></div>';
    for (const key of ["Enter", "h", "i"]) press(title, key, vi.fn());
    vi.advanceTimersByTime(EDITOR_MAX_WAIT_MS);
    expect(title.value).toBe("Titlehi");
  });

  it("gives the text back on history navigation, before the page changes", () => {
    const { title } = setup();
    for (const key of ["Enter", "h", "i"]) press(title, key, vi.fn());
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(title.value).toBe("Titlehi");
  });

  it("gives the text back when the Navigation API announces another page, not a query change", () => {
    const navigation = new EventTarget();
    vi.stubGlobal("navigation", navigation);
    const { title } = setup();
    for (const key of ["Enter", "h", "i"]) press(title, key, vi.fn());
    const navigate = (url: string): boolean => navigation.dispatchEvent(Object.assign(new Event("navigate"), { destination: { url } }));
    navigate(`${window.location.origin}${window.location.pathname}?peek=1`);
    expect(title.value).toBe("Title");
    navigate(`${window.location.origin}/p/other`);
    expect(title.value).toBe("Titlehi");
    vi.unstubAllGlobals();
  });

  it("never puts the text on another page that reuses the title", async () => {
    const { title, body } = setup();
    const insert = vi.fn();
    title.dataset["pageId"] = "a";
    for (const key of ["Enter", "h", "i"]) press(title, key, insert);
    title.dataset["pageId"] = "b";
    body.innerHTML = '<div contenteditable="true"></div>';
    await new Promise((resolve) => setTimeout(resolve));
    expect(insert).not.toHaveBeenCalled();
    expect(title.value).toBe("Title");
    expect(press(title, "x", insert)).toBe(false);
  });

  it("keeps the keys for the body when the window, not the title, loses focus", async () => {
    const { title, body } = setup();
    const insert = vi.fn();
    title.focus();
    press(title, "Enter", insert);
    press(title, "h", insert);
    title.dispatchEvent(new FocusEvent("blur"));
    expect(press(title, "i", insert)).toBe(true);
    body.innerHTML = '<div contenteditable="true"></div>';
    await vi.waitFor(() => expect(insert).toHaveBeenCalledWith("hi"));
  });

  it("inserts a multi-line paste itself, so maxLength never cuts the raw text", () => {
    const { title } = setup();
    title.value = "x".repeat(1_996);
    title.setSelectionRange(1_996, 1_996);
    const preventDefault = vi.fn();
    const onChange = vi.fn();
    const clipboardData = { getData: () => "a\n\n\n\nb" };
    handleTitlePaste({ currentTarget: title, clipboardData, preventDefault } as never, onChange);
    expect(preventDefault).toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledWith(`${"x".repeat(1_996)}a b`);
  });

  it("turns each run of line breaks into one space", () => {
    expect(singleLine("Line one\nLine two\r\n\r\nLine three")).toBe("Line one Line two Line three");
  });
});
