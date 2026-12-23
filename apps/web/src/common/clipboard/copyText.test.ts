// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { toastStore } from "../ui/index.ts";
import { copyLinkWithToast, copyText } from "./copyText.ts";

/** jsdom has no execCommand: this one fires the `copy` event as a browser does. */
function stubExecCommand(): { data: () => string } {
  let data = "";
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    value: vi.fn(() => {
      const event = new Event("copy", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: { setData: (_: string, text: string) => void (data = text) } });
      document.body.dispatchEvent(event);
      return true;
    }),
  });
  return { data: () => data };
}

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "execCommand");
  for (const toast of toastStore.getState()) toastStore.dismiss(toast.id);
});

const messages = (): string[] => toastStore.getState().map((t) => t.message);

describe("copyText", () => {
  it("copies without navigator.clipboard (insecure origin)", async () => {
    vi.stubGlobal("navigator", {});
    const clipboard = stubExecCommand();
    await expect(copyText("https://x/y")).resolves.toBe(true);
    expect(clipboard.data()).toBe("https://x/y");
    expect(document.body.textContent).toBe("");
  });

  it("falls back when writeText rejects", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: () => Promise.reject(new Error("denied")) } });
    const clipboard = stubExecCommand();
    await expect(copyText("abc")).resolves.toBe(true);
    expect(clipboard.data()).toBe("abc");
  });

  it("says so when copying is impossible", async () => {
    vi.stubGlobal("navigator", {});
    await copyLinkWithToast("https://x/y");
    expect(messages()).toEqual(["Couldn't copy the link"]);
  });
});
