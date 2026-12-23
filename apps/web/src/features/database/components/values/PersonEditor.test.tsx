// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { UserId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { PersonEditor } from "./PersonEditor.tsx";
import { uid } from "./test-api.ts";

const server = vi.hoisted(() => ({ online: true }));

vi.mock("../../../../common/api/index.ts", () => ({
  api: () => ({
    client: {
      get: () =>
        server.online
          ? Promise.resolve({
              members: [
                { userId: "01950000-0000-7000-8000-000000000002", name: "Ada Lovelace", image: null },
                { userId: "01950000-0000-7000-8000-000000000009", name: "Grace Hopper", image: null },
              ],
            })
          : Promise.reject(new Error("offline")),
    },
  }),
}));

const account = vi.hoisted(() => ({ workspaceId: "01950000-0000-7000-8000-000000000001" }));

vi.mock("../../../account/index.ts", () => {
  const state = () => ({ current: { index: 0, user: { userId: "01950000-0000-7000-8000-000000000002" } }, workspace: { workspace: { id: account.workspaceId } } });
  return { accountStore: { getState: state }, useAccountStore: (select: (s: unknown) => unknown) => select(state()) };
});

setupDom();

const ada = UserId.parse("01950000-0000-7000-8000-000000000002");
const grace = UserId.parse("01950000-0000-7000-8000-000000000009");

function open(value: unknown) {
  const onChange = vi.fn();
  render(<PersonEditor value={value} anchor={document.body} onChange={onChange} onClose={vi.fn()} />);
  return { onChange, search: () => screen.getByRole("textbox", { name: "Search for a person" }) };
}

describe("PersonEditor", () => {
  it("adds a picked member and removes a chosen one", async () => {
    const { onChange } = open([ada]);
    fireEvent.click(await screen.findByRole("button", { name: /Grace Hopper/ }));
    expect(onChange).toHaveBeenLastCalledWith([ada, grace]);
    fireEvent.click(screen.getByRole("button", { name: "Remove Ada Lovelace" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it("removes the last chosen person with Backspace in an empty search", () => {
    const { onChange, search } = open([ada, grace]);
    fireEvent.keyDown(search(), { key: "Backspace" });
    expect(onChange).toHaveBeenLastCalledWith([ada]);
  });

  it("searches by name and picks with the keyboard", async () => {
    const { onChange, search } = open([]);
    await screen.findByRole("button", { name: /Grace Hopper/ });
    fireEvent.change(search(), { target: { value: "grace" } });
    expect(screen.queryByRole("button", { name: /Ada Lovelace/ })).toBeNull();
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith([grace]);
  });

  it("says it needs a connection when no member list can be had", async () => {
    server.online = false;
    account.workspaceId = uid(7);
    open([]);
    expect((await screen.findByRole("status")).textContent).toContain("People need a connection");
  });
});
