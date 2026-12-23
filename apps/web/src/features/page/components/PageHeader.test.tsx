// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { PageDetail } from "@tn/core/contracts";
import { setupDom } from "../../../test/dom.ts";
import { PageHeader } from "./PageHeader.tsx";

vi.mock("../../account/index.ts", () => ({ useAccount: () => ({}) }));
vi.mock("../../comments/index.ts", () => ({
  useCommentSummary: () => undefined,
  useOpenThreadCount: () => 3,
  requestPageComment: vi.fn(),
}));
vi.mock("../../sidebar/index.ts", () => ({
  sidebarActions: { addFavorite: vi.fn(), removeFavorite: vi.fn() },
  sidebarStore: { subscribe: () => () => undefined, getState: () => ({ favorites: [] }) },
}));

setupDom();

const detail = {
  page: { id: "p1", parentType: "team", icon: null, updatedAt: new Date().toISOString() },
  breadcrumbs: [],
  canEdit: true,
} as unknown as PageDetail;

function renderHeader(draftTitle: string, disabled = false) {
  return render(
    <PageHeader
      detail={detail}
      draftTitle={draftTitle}
      disabled={disabled}
      onTitleChange={() => undefined}
      onToggleComments={() => undefined}
    />,
  );
}

describe("PageHeader", () => {
  it("shows the open-thread count next to Comments, and the edited time", () => {
    renderHeader("Doc");
    expect(screen.getByRole("button", { name: "Comments" }).textContent).toBe("Comments3");
    expect(screen.getByText("Edited just now")).toBeTruthy();
  });

  it("focuses an empty title, with the New page placeholder, and sets the document title", () => {
    const view = renderHeader("");
    const title = screen.getByRole("textbox", { name: "Page title" });
    expect(document.activeElement).toBe(title);
    expect(title.getAttribute("placeholder")).toBe("New page");
    expect(document.title).toBe("Untitled");
    view.unmount();
    expect(document.title).toBe("Qotion");
  });

  it("leaves focus alone on a titled page and swallows Enter without an editor", () => {
    renderHeader("Doc");
    const title = screen.getByRole("textbox", { name: "Page title" });
    expect(document.activeElement).not.toBe(title);
    expect(fireEvent.keyDown(title, { key: "Enter" })).toBe(false);
  });

  it("offers Add cover between Add icon and Add comment, only while there is no cover", () => {
    const onAddCover = vi.fn();
    const props = { draftTitle: "Doc", disabled: false, onTitleChange: () => undefined, onIconChange: () => undefined, onAddCover };
    const view = render(<PageHeader detail={detail} {...props} />);
    const labels = [...view.container.querySelectorAll(".page-header__control")].map((el) => el.textContent);
    expect(labels).toEqual(["Add icon", "Add cover", "Add comment"]);
    fireEvent.click(screen.getByRole("button", { name: "Add cover" }));
    expect(onAddCover).toHaveBeenCalledOnce();

    const covered = { ...detail, page: { ...detail.page, cover: { v: 1, kind: "gallery", id: "red" } } } as PageDetail;
    view.rerender(<PageHeader detail={covered} {...props} />);
    expect(screen.queryByRole("button", { name: "Add cover" })).toBeNull();
    view.rerender(<PageHeader detail={detail} {...props} disabled />);
    expect(screen.queryByRole("button", { name: "Add cover" })).toBeNull();
  });
});
