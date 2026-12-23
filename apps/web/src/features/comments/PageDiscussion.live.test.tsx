// @vitest-environment jsdom
// The page's host loads and subscribes once; the discussion under the title only reads the store.
import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { PageId } from "@tn/core/contracts";
import { setupDom } from "../../test/dom.ts";
import { PageDiscussion } from "./PageDiscussion.tsx";

const PAGE_ID = PageId.parse("01950000-0000-7000-8000-000000000101");

const spies = vi.hoisted(() => ({ load: vi.fn(async () => undefined), getSocket: vi.fn() }));

vi.mock("../../common/realtime/index.ts", () => ({ getSocket: spies.getSocket }));
vi.mock("../account/index.ts", () => ({
  useAccount: () => ({ accountIndex: 0, userId: "u1", workspace: { id: "w1", slug: "w" } }),
  useAccountStore: () => undefined,
}));
vi.mock("./useStore.ts", () => {
  const state = { pageId: null, threads: [], names: {}, mentionable: [], error: null };
  return {
    commentsStore: { actions: { load: spies.load }, getState: () => state },
    useCommentsStore: (select: (s: object) => unknown) => select(state),
  };
});

setupDom();

it("neither loads the page nor subscribes to the socket", () => {
  render(<PageDiscussion pageId={PAGE_ID} always readOnly={false} />);
  expect(spies.load).not.toHaveBeenCalled();
  expect(spies.getSocket).not.toHaveBeenCalled();
});
