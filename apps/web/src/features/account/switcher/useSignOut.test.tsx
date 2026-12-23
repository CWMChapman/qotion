// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { UserId, WorkspaceId } from "@tn/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as pending from "../../../common/offline/pending.ts";
import { setupDom } from "../../../test/dom.ts";
import * as authChannel from "../authChannel.ts";
import { accountActions } from "../store.ts";
import { type SwitcherAccount, switcherActions, switcherStore } from "./store.ts";
import { useSignOut } from "./useSignOut.ts";

setupDom();

const ADA = UserId.parse("01950000-0000-7000-8000-000000000001");
const BOB = UserId.parse("01950000-0000-7000-8000-000000000002");

function account(index: number, userId: UserId): SwitcherAccount {
  return { index, userId, name: "N", email: "n@test.local", image: null, workspaces: [], status: "ready" };
}

const ACTIVE = { accountIndex: 0, userId: ADA, workspace: { id: WorkspaceId.parse(ADA), slug: "x", name: "X" } };

describe("useSignOut", () => {
  afterEach(() => vi.restoreAllMocks());

  it("posts every removed account and holds the local sign-out until it has left", async () => {
    let accounts = [account(0, ADA), account(1, BOB)];
    vi.spyOn(switcherStore, "getState").mockImplementation(() => ({ accounts, status: "ready", error: null }));
    const heldDuringSignOut: boolean[] = [];
    vi.spyOn(switcherActions, "signOutAll").mockImplementation(async () => {
      heldDuringSignOut.push(authChannel.isSigningOutHere());
      accounts = [];
    });
    vi.spyOn(accountActions, "boot").mockImplementation(async () => {
      heldDuringSignOut.push(authChannel.isSigningOutHere());
    });
    const post = vi.spyOn(authChannel, "postSignedOut").mockImplementation(() => undefined);
    const { result } = renderHook(() => useSignOut(ACTIVE, () => undefined));

    await act(async () => void (await result.current.handleSignOutAll()));

    expect(post.mock.calls).toEqual([[ADA], [BOB]]);
    expect(heldDuringSignOut).toEqual([true, true]);
    expect(authChannel.isSigningOutHere()).toBe(false);
  });

  it("asks before dropping unsynced changes; force skips the check; nothing pending never asks", async () => {
    vi.spyOn(switcherStore, "getState").mockImplementation(() => ({ accounts: [account(0, ADA)], status: "ready", error: null }));
    const signOut = vi.spyOn(switcherActions, "signOut").mockImplementation(async () => undefined);
    vi.spyOn(pending, "waitForSynced").mockImplementation(async () => false);
    const count = vi.spyOn(pending, "pendingFor").mockReturnValue(2);
    const { result } = renderHook(() => useSignOut(ACTIVE, () => undefined));

    let answer: unknown;
    await act(async () => void (answer = await result.current.handleSignOut(ADA)));
    expect(answer).toEqual({ needsConfirm: 2 });
    expect(signOut).not.toHaveBeenCalled();
    expect(result.current.signingOut).toBe(false);

    await act(async () => void (answer = await result.current.handleSignOut(ADA, { force: true })));
    expect(answer).toBeNull();
    expect(signOut).toHaveBeenCalledTimes(1);

    count.mockReturnValue(0);
    await act(async () => void (answer = await result.current.handleSignOut(ADA)));
    expect(answer).toBeNull();
    expect(signOut).toHaveBeenCalledTimes(2);
  });

  it("does not ask when the stored pending flag clears shortly after the sync", async () => {
    vi.spyOn(switcherStore, "getState").mockImplementation(() => ({ accounts: [account(0, ADA)], status: "ready", error: null }));
    const signOut = vi.spyOn(switcherActions, "signOut").mockImplementation(async () => undefined);
    vi.spyOn(pending, "pendingFor").mockReturnValue(0);
    const stored = vi.spyOn(pending, "storedPendingFor").mockResolvedValueOnce(1).mockResolvedValue(0);
    const { result } = renderHook(() => useSignOut(ACTIVE, () => undefined));

    let answer: unknown;
    await act(async () => void (answer = await result.current.handleSignOut(ADA)));

    expect(answer).toBeNull();
    expect(stored).toHaveBeenCalledTimes(2);
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("explains that logging out needs a connection and does not call the API offline", async () => {
    vi.spyOn(switcherStore, "getState").mockImplementation(() => ({ accounts: [account(0, ADA)], status: "ready", error: null }));
    const signOut = vi.spyOn(switcherActions, "signOut").mockImplementation(async () => undefined);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { result } = renderHook(() => useSignOut(ACTIVE, () => undefined));

    await act(async () => void (await result.current.handleSignOut(ADA)));

    expect(result.current.signOutError).toBe("You're offline — logging out needs a connection");
    expect(signOut).not.toHaveBeenCalled();
  });
});
