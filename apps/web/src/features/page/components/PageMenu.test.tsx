// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PageId } from "@tn/core/contracts";
import { MobileComments } from "./mobileComments.tsx";
import { PageMenu } from "./PageMenu.tsx";

vi.mock("../../account/index.ts", () => ({ useAccount: () => ({ accountIndex: 0, workspace: { slug: "ws" } }) }));
vi.mock("../../notifications/index.ts", () => ({ WatchMenuItems: () => null }));
vi.mock("../../comments/index.ts", () => ({ useOpenThreadCount: () => 0 }));
vi.mock("../useLastEdited.ts", () => ({ useLastEdited: () => null }));

const PAGE_ID = "01950000-0000-7000-8000-000000000101" as PageId;
const matchMedia = window.matchMedia;
const toggle = () => undefined;
const desktop = (media: string) =>
  ({ media, matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList;

beforeEach(() => {
  window.matchMedia = (media: string) =>
    ({ media, matches: media.includes("max-width: 768px"), addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList;
});
afterEach(() => {
  cleanup();
  window.matchMedia = matchMedia;
});

const trigger = () => screen.getByRole<HTMLButtonElement>("button", { name: "Page actions" });
const item = (name: RegExp) => screen.getByRole<HTMLButtonElement>("menuitem", { name });

describe("PageMenu for a reader", () => {
  it("opens on a phone for the comments, with the writes off", () => {
    render(
      <MobileComments.Provider value={() => undefined}>
        <PageMenu pageId={PAGE_ID} disabled />
      </MobileComments.Provider>,
    );
    expect(trigger().disabled).toBe(false);
    fireEvent.click(trigger());
    expect(item(/^Comments/).disabled).toBe(false);
    for (const name of [/^Duplicate/, /^Move to…/, /^Move to Trash/]) expect(item(name).disabled).toBe(true);
    expect(item(/^Export/).disabled).toBe(false);
  });

  it("opens on desktop too, showing the layout switches but not letting them change", () => {
    window.matchMedia = desktop;
    render(<PageMenu pageId={PAGE_ID} disabled smallText onToggleSmallText={toggle} onToggleFullWidth={toggle} />);
    fireEvent.click(trigger());
    fireEvent.click(item(/^Appearance/));
    for (const [name, checked] of [["Small text", "true"], ["Full width", "false"]] as const) {
      const control = screen.getByRole<HTMLButtonElement>("switch", { name });
      expect(control.getAttribute("aria-checked")).toBe(checked);
      expect(control.disabled).toBe(true);
    }
    for (const name of [/^Duplicate/, /^Move to…/, /^Move to Trash/]) expect(item(name).disabled).toBe(true);
  });
});

describe("PageMenu on a database template", () => {
  it("offers no Duplicate, Move or Trash, which the server refuses", () => {
    render(<PageMenu pageId={PAGE_ID} disabled={false} template />);
    fireEvent.click(trigger());
    expect(item(/^Copy link/).disabled).toBe(false);
    for (const name of [/^Duplicate/, /^Move to…/, /^Move to Trash/, /^Export/]) expect(screen.queryByRole("menuitem", { name })).toBeNull();
  });
});

describe("PageMenu layout switches on a phone", () => {
  it("are not offered", () => {
    render(<PageMenu pageId={PAGE_ID} disabled={false} onToggleSmallText={toggle} onToggleFullWidth={toggle} />);
    fireEvent.click(trigger());
    expect(screen.queryByRole("menuitem", { name: /^Appearance/ })).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
  });
});
