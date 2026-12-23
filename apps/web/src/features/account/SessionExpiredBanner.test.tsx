// @vitest-environment jsdom
import { UserId } from "@tn/core/contracts";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lockUser, unlockUser } from "../../common/offline/sessionLock.ts";
import { setupDom } from "../../test/dom.ts";
import { SessionExpiredBanner } from "./SessionExpiredBanner.tsx";

vi.mock("../../common/offline/pending.ts", () => ({
  storedPendingFor: async () => 0,
  subscribePending: () => () => undefined,
}));

setupDom();

const USER = UserId.parse("01950000-0000-7000-8000-000000000001");

describe("SessionExpiredBanner", () => {
  afterEach(() => unlockUser(USER));

  it("opens the discard dialog outside the alert bar and its transformed stack", async () => {
    lockUser(USER, "a@example.com");
    const { container } = render(<SessionExpiredBanner />);
    await userEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    const dialog = screen.getByRole("dialog");
    expect(container.contains(dialog)).toBe(false);
    expect(screen.getByRole("alert").contains(dialog)).toBe(false);
  });
});
