import type { PageId } from "@tn/core/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSubPage } from "./subPage.ts";

const mocks = vi.hoisted(() => ({ create: vi.fn(), navigate: vi.fn() }));

vi.mock("../../../../common/routing/index.ts", () => ({
  activeWorkspace: () => null,
  navigate: mocks.navigate,
  pagePath: (_ws: unknown, id: string) => `/p/${id}`,
}));
vi.mock("../../../sidebar/index.ts", () => ({
  sidebarActions: { create: mocks.create },
  sidebarStore: { getState: () => ({ pages: { parent: { teamId: "team" } } }) },
}));

const parent = "parent" as PageId;
const ws = { n: "0", slug: "acme" };

describe("createSubPage", () => {
  beforeEach(() => vi.clearAllMocks());

  it("hands the new id to onCreated before navigating", async () => {
    mocks.create.mockResolvedValue("child");
    const onCreated = vi.fn();
    await createSubPage(parent, ws, onCreated);
    expect(onCreated).toHaveBeenCalledWith("child");
    expect(onCreated.mock.invocationCallOrder[0]).toBeLessThan(mocks.navigate.mock.invocationCallOrder[0]!);
  });

  it("does nothing more when the create fails", async () => {
    mocks.create.mockResolvedValue(null);
    const onCreated = vi.fn();
    await createSubPage(parent, ws, onCreated);
    expect(onCreated).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});
