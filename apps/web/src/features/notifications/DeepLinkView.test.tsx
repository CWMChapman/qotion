// @vitest-environment jsdom
import {
  NotificationId,
  type NotificationItem,
  PageId,
  ThreadId,
  UserId,
} from "@tn/core/contracts";
import { render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { DeepLinkView } from "./DeepLinkView.tsx";

setupDom();

const NOTIFICATION_ID = NotificationId.parse("01950000-0000-7000-8000-000000000c01");
const USER_ID = UserId.parse("01950000-0000-7000-8000-000000000001");
const PAGE_ID = PageId.parse("01950000-0000-7000-8000-000000000030");
const THREAD_ID = ThreadId.parse("01950000-0000-7000-8000-000000000a01");

const ITEM: NotificationItem = {
  id: NOTIFICATION_ID,
  type: "mention",
  createdAt: "2026-12-09T11:00:00.000Z",
  readAt: null,
  workspaceSlug: "acme",
  actor: { kind: "user", id: USER_ID, name: "Ada", clientName: null },
  page: { id: PAGE_ID, title: "Roadmap" },
  blockId: "block-7",
  threadId: THREAD_ID,
  commentId: null,
  excerpt: "Check this",
  statusChange: null,
};

describe("DeepLinkView", () => {
  it("navigates to /u/1/w/<slug>/p/<id>?thread=...#block-... when user is at index 1", async () => {
    const navigate = vi.fn();
    const markRead = vi.fn(async () => undefined);
    const fetchNotification = vi.fn(async () => ITEM);

    render(
      <DeepLinkView
        notificationId={NOTIFICATION_ID}
        userIdParam={USER_ID}
        pathname={`/n/${NOTIFICATION_ID}`}
        search={`?u=${USER_ID}`}
        deps={{
          indexFor: () => 1,
          fetchNotification,
          markRead,
          navigate,
        }}
      />,
    );

    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith(
        `/u/1/w/acme/p/${PAGE_ID}?thread=${THREAD_ID}#block-block-7`,
        { replace: true },
      );
    });
    expect(fetchNotification).toHaveBeenCalledWith(1, USER_ID, NOTIFICATION_ID);
    expect(markRead).toHaveBeenCalledWith(1, USER_ID, ITEM);
  });

  it("redirects unknown user to sign-in with encoded next", async () => {
    const navigate = vi.fn();
    const fetchNotification = vi.fn();
    const pathname = `/n/${NOTIFICATION_ID}`;
    const search = `?u=${USER_ID}`;

    render(
      <DeepLinkView
        notificationId={NOTIFICATION_ID}
        userIdParam={USER_ID}
        pathname={pathname}
        search={search}
        deps={{
          indexFor: () => null,
          fetchNotification,
          navigate,
        }}
      />,
    );

    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith(
        `/sign-in?next=${encodeURIComponent(`${pathname}${search}`)}`,
        { replace: true },
      );
    });
    expect(fetchNotification).not.toHaveBeenCalled();
  });

  it("keeps the #block- target in next when sending an unknown user to sign-in", async () => {
    const navigate = vi.fn();

    render(
      <DeepLinkView
        notificationId={NOTIFICATION_ID}
        userIdParam={USER_ID}
        pathname={`/n/${NOTIFICATION_ID}`}
        search={`?u=${USER_ID}`}
        hash="#block-1"
        deps={{ indexFor: () => null, navigate }}
      />,
    );

    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith(expect.stringContaining("%23block-1"), { replace: true });
    });
  });

  it("navigates home with no API call for invalid/traversal notificationId", async () => {
    const navigate = vi.fn();
    const indexFor = vi.fn();
    const fetchNotification = vi.fn();

    render(
      <DeepLinkView
        notificationId="../../x"
        userIdParam={USER_ID}
        pathname="/n/..%2F..%2Fx"
        search={`?u=${USER_ID}`}
        deps={{
          indexFor,
          fetchNotification,
          navigate,
        }}
      />,
    );

    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith("/", { replace: true });
    });
    expect(indexFor).not.toHaveBeenCalled();
    expect(fetchNotification).not.toHaveBeenCalled();
  });
});
