// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import { PageId, RowId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { PageCommentsDrawer } from "./components/PageCommentsDrawer.tsx";
import { PeekBody } from "./PeekBody.tsx";

const HOST = PageId.parse("01950000-0000-7000-8000-000000000101");
const ROW = RowId.parse("01950000-0000-7000-8000-000000000102");

const list = vi.hoisted(() => vi.fn());

vi.mock("../comments/api.ts", () => ({ commentsApi: { list } }));
vi.mock("../account/index.ts", () => ({
  useAccountStore: () => "Ada",
  useAccount: () => ({ accountIndex: 0, userId: "u", workspace: { id: "w", slug: "ada" } }),
}));
vi.mock("../editor/index.ts", () => ({ CollabEditor: () => null }));
vi.mock("../../common/realtime/index.ts", () => ({
  getSocket: () => ({ subscribe: () => () => undefined, onReset: () => () => undefined }),
}));

setupDom();

describe("PeekBody", () => {
  it("shows the row's own discussions, with no panel", async () => {
    list.mockResolvedValue({ threads: [] });
    render(<PeekBody rowId={ROW} />);
    expect(await screen.findByRole("region", { name: "Discussions" })).toBeTruthy();
    expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();
  });
});

function Screen({ peek }: { peek: boolean }) {
  return (
    <>
      <PageCommentsDrawer pageId={HOST} onSelectBlock={() => undefined} onClose={() => undefined} />
      {peek && <PeekBody rowId={ROW} />}
    </>
  );
}

// The peek mounts the page discussion only while no host drawer is open.
describe("PeekBody beside the host comments drawer", () => {
  it("never takes over the drawer's comments, while the peek is open or after it closes", async () => {
    const body = { v: 1, spans: [{ type: "text", text: "Host thread" }] };
    const comment = { id: "c1", author: { id: "u", name: "Ada" }, body, createdAt: "2026-12-10T00:00:00.000Z", editedAt: null, deletedAt: null };
    list.mockImplementation(async (ctx: { pageId: string }) => ({
      threads: ctx.pageId === HOST ? [{ id: "t1", blockId: null, resolvedAt: null, comments: [comment] }] : [],
    }));
    const view = render(<Screen peek={false} />);
    await screen.findByText("Host thread");

    view.rerender(<Screen peek />);
    await waitFor(() => expect(screen.getAllByRole("complementary", { name: "Comments" })).toHaveLength(1));
    expect(screen.queryByRole("region", { name: "Discussions" })).toBeNull();
    view.rerender(<Screen peek={false} />);

    expect(screen.getByText("Host thread")).toBeTruthy();
    expect(list.mock.calls.every(([ctx]) => (ctx as { pageId: string }).pageId === HOST)).toBe(true);
  });
});
