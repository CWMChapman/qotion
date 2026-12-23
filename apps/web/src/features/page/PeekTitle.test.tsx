// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { CollectionId, RowId } from "@tn/core/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { PeekTitle } from "./PeekTitle.tsx";

const ROW = RowId.parse("01950000-0000-7000-8000-000000000101");
const DB = CollectionId.parse("01950000-0000-7000-8000-000000000102");

const patchRow = vi.hoisted(() => vi.fn());
const keepalive = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("../account/index.ts", () => ({
  useAccount: () => ({ accountIndex: 0, userId: "u", workspace: { id: "w" } }),
}));
vi.mock("../database/index.ts", () => {
  const state = { rows: {} };
  return {
    databaseActions: { patchRow },
    databaseSelectors: { properties: () => [{ id: "title-prop", type: "title" }] },
    useDatabase: (select: (s: typeof state) => unknown) => select(state),
  };
});
vi.mock("./api.ts", () => ({ pageApi: { patchTitleKeepalive: keepalive } }));

setupDom();

describe("PeekTitle", () => {
  beforeEach(() => {
    patchRow.mockClear();
    keepalive.mockClear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("turns newline runs into one space", () => {
    render(<PeekTitle rowId={ROW} collectionId={DB} onEnter={vi.fn()} />);
    const title = screen.getByLabelText<HTMLTextAreaElement>("Row title");
    fireEvent.change(title, { target: { value: "line one\n\nline two\nline three" } });
    expect(title.value).toBe("line one line two line three");
  });

  const typeTitle = () => {
    const view = render(<PeekTitle rowId={ROW} collectionId={DB} onEnter={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Row title"), { target: { value: "Typed" } });
    return view;
  };

  it("sends a pending title once with a keepalive request on pagehide", () => {
    const view = typeTitle();
    fireEvent(window, new Event("pagehide"));
    view.unmount();

    expect(keepalive).toHaveBeenCalledTimes(1);
    expect(keepalive).toHaveBeenCalledWith(expect.objectContaining({ pageId: ROW, title: "Typed" }));
    expect(patchRow).not.toHaveBeenCalled();
  });

  it("saves a pending title through the store once when the tab is hidden", () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const view = typeTitle();
    fireEvent(document, new Event("visibilitychange"));
    expect(patchRow).toHaveBeenCalledTimes(1);
    expect(patchRow).toHaveBeenCalledWith(ROW, { "title-prop": expect.anything() });
    view.unmount();

    expect(patchRow).toHaveBeenCalledTimes(1);
    expect(keepalive).not.toHaveBeenCalled();
  });
});
