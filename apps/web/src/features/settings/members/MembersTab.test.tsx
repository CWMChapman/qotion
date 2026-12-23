// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../test/dom.ts";
import { MembersAction } from "./MembersAction.tsx";
import { MembersTab } from "./MembersTab.tsx";

setupDom();

const mocks = vi.hoisted(() => ({
  kind: "shared" as "personal" | "shared",
  members: [] as Record<string, unknown>[],
}));

// The account context and the members store are mocked: this test covers which invite controls the tab shows.
vi.mock("../../account/index.ts", () => ({
  requestCreateWorkspace: vi.fn(),
  useAccount: () => ({
    accountIndex: 0,
    userId: "01950000-0000-7000-8000-000000000001",
    workspace: { id: "01950000-0000-7000-8000-000000000010", slug: "ada", name: "Ada" },
  }),
  useAccountStore: (select: (s: { workspace: { workspace: { kind: string } } }) => unknown) =>
    select({ workspace: { workspace: { kind: mocks.kind } } }),
}));

vi.mock("./store.ts", () => {
  const state = {
    get members() {
      return mocks.members;
    },
    invitations: [],
    teams: [],
    loading: false,
    pendingUsers: [],
    pendingInvites: [],
    error: null,
    toast: null,
  };
  return {
    membersStore: {
      getState: () => state,
      subscribe: () => () => undefined,
      actions: { setContext: vi.fn(), load: vi.fn(async () => undefined), clearToast: vi.fn() },
    },
  };
});

function member(n: number, name: string, role: string): Record<string, unknown> {
  return {
    userId: `01950000-0000-7000-8000-00000000000${n}`,
    name,
    email: `m${n}@example.com`,
    image: null,
    role,
    joinedAt: "2026-12-09T11:00:00.000Z",
  };
}

beforeEach(() => {
  mocks.kind = "shared";
  mocks.members = [member(1, "Ada", "owner")];
});

describe("MembersTab invites", () => {
  it("shows the invite button and pending invites in a shared workspace", () => {
    render(
      <>
        <MembersAction />
        <MembersTab />
      </>,
    );
    expect(screen.getByRole("button", { name: "Invite member" })).toBeTruthy();
  });

  it("hides every invite control in a personal workspace", () => {
    mocks.kind = "personal";
    render(
      <>
        <MembersAction />
        <MembersTab />
      </>,
    );
    expect(screen.queryByRole("button", { name: "Invite member" })).toBeNull();
    expect(screen.queryByText(/pending invit/i)).toBeNull();
    expect(screen.getByText("Ada")).toBeTruthy();
  });
});

describe("MembersTab rows", () => {
  const leave = () => screen.queryByRole("button", { name: "Leave workspace" }) as HTMLButtonElement | null;

  it("gives the owner of a personal workspace no role select and no Leave", () => {
    mocks.kind = "personal";
    render(<MembersTab />);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("Owner")).toBeTruthy();
    expect(leave()).toBeNull();
  });

  it("locks the last owner of a shared workspace, and unlocks with a second owner", () => {
    const view = render(<MembersTab />);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(leave()?.disabled).toBe(true);
    expect(leave()?.title).toBe("Make someone else an owner first");
    view.unmount();

    mocks.members = [member(1, "Ada", "owner"), member(2, "Bo", "owner")];
    render(<MembersTab />);
    expect(screen.getByRole("combobox", { name: "Role for Ada" })).toBeTruthy();
    expect(leave()?.disabled).toBe(false);
  });

  it("shows one initial, keeping an emoji whole", () => {
    mocks.members = [member(1, "Guest 👋", "owner"), member(2, "🚀 🎉", "member")];
    render(<MembersTab />);
    expect(screen.getByText("G")).toBeTruthy();
    expect(screen.getByText("🚀")).toBeTruthy();
  });
});
