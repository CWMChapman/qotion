// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { PageId } from "@tn/core/contracts";
import { toastStore } from "../../../common/ui/index.ts";
import { setupDom } from "../../../test/dom.ts";
import { TrashedBanner } from "./TrashedBanner.tsx";

setupDom();

vi.mock("../../account/index.ts", () => ({ useAccount: () => ({ accountIndex: 0, workspace: { slug: "ada" } }) }));
vi.mock("../../sidebar/index.ts", () => ({
  sidebarStore: { getState: () => ({ teams: [{ id: "team-1", name: "General" }] }) },
}));
vi.mock("../store.ts", () => ({
  pageActions: {
    restore: async (_id: string, _ctx: undefined, onRestored: (res: unknown) => void) => {
      onRestored({ restoredTo: "team-root", page: { teamId: "team-1" } });
      return true;
    },
  },
}));

describe("TrashedBanner", () => {
  it("says a restored child went to the team root when its parent is still in Trash", async () => {
    render(<TrashedBanner pageId={"p1" as PageId} title="Child" />);
    await userEvent.click(screen.getByRole("button", { name: "Restore page" }));
    expect(toastStore.getState().map((t) => t.message)).toEqual(["Restored to General root — its parent is in Trash"]);
  });
});
