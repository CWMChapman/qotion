// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { PageId, WorkspaceId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import type { SocketEvent } from "../../../common/realtime/index.ts";
import { setupDom } from "../../../test/dom.ts";
import { useLiveRecents } from "./useLiveRecents.ts";

const server = vi.hoisted(() => ({
  trashedAt: null as string | null,
  listeners: new Set<(event: unknown) => void>(),
}));

vi.mock("../../account/index.ts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAccount: () => ({
    accountIndex: 0,
    userId: "01950000-0000-7000-8000-000000000001",
    workspace: { id: "01950000-0000-7000-8000-000000000010" },
  }),
}));
vi.mock("../../../common/api/index.ts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  api: () => ({
    client: {
      get: () => Promise.resolve({ page: { trashedAt: server.trashedAt, icon: null, title: "Row" }, breadcrumbs: [] }),
    },
  }),
}));
vi.mock("../../../common/realtime/index.ts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSocket: () => ({
    subscribe: (listener: (event: unknown) => void) => {
      server.listeners.add(listener);
      return () => server.listeners.delete(listener);
    },
  }),
}));

const pageId = PageId.parse("01950000-0000-7000-8000-000000000101");
const entries = [{ workspaceId: WorkspaceId.parse("01950000-0000-7000-8000-000000000010"), pageId, title: "Row" }];

describe("useLiveRecents", () => {
  setupDom();

  it("asks again, and drops the row, when it is trashed after its check answered", async () => {
    const view = renderHook(() => useLiveRecents(entries, { keepUnchecked: true }));
    await waitFor(() => expect(view.result.current.checking).toBe(false));
    expect(view.result.current.entries).toHaveLength(1);

    server.trashedAt = "2026-12-10T00:00:00.000Z";
    const event = { event: "page.trashed", pageId, pageIds: [pageId] } as unknown as SocketEvent;
    act(() => server.listeners.forEach((listener) => listener(event)));

    await waitFor(() => expect(view.result.current.entries).toHaveLength(0));
  });
});
