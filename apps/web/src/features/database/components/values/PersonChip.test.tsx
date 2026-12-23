// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { UserId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { rememberMembers } from "../../../people/index.ts";
import { PersonChip } from "./PersonChip.tsx";
import { USER, WS, uid } from "./test-api.ts";

const server = vi.hoisted(() => ({ answer: (() => {}) as (body: unknown) => void }));

vi.mock("../../../../common/api/index.ts", () => ({
  api: () => ({ client: { get: () => new Promise((resolve) => (server.answer = resolve)) } }),
}));

vi.mock("../../../account/index.ts", () => {
  const state = {
    current: { index: 0, user: { userId: "01950000-0000-7000-8000-000000000002" } },
    workspace: { workspace: { id: "01950000-0000-7000-8000-000000000001" } },
  };
  return { accountStore: { getState: () => state }, useAccountStore: (select: (s: unknown) => unknown) => select(state) };
});

setupDom();

describe("PersonChip", () => {
  it("stays blank on a partly filled list until the full list has arrived", async () => {
    rememberMembers({ account: 0, userId: USER, workspaceId: WS }, [{ id: USER, name: "Ada Lovelace", image: null }]);
    render(<PersonChip userId={UserId.parse(uid(9))} />);
    expect(screen.queryByText("Unknown user")).toBeNull();

    server.answer({ members: [] });
    // The id is missing from the first answer, so the list is fetched once more.
    await vi.waitFor(() => {
      server.answer({ members: [] });
      expect(screen.getByText("Unknown user")).toBeTruthy();
    });
  });
});
