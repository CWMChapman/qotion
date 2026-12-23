// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { navigate } from "../../common/routing/index.ts";
import { setupDom } from "../../test/dom.ts";
import { PageRoute } from "./PageRoute.tsx";
import type { DatabaseBody } from "./PageView.tsx";

const PAGE = "01950000-0000-7000-8000-000000000101";
const ROW_A = "01950000-0000-7000-8000-000000000102";
const ROW_B = "01950000-0000-7000-8000-000000000103";

const seen = vi.hoisted((): unknown[] => []);

vi.mock("./PageView.tsx", () => ({
  PageView: ({ database }: { database: unknown }) => {
    seen.push(database);
    return null;
  },
}));
vi.mock("./Peek.tsx", () => ({ Peek: () => null }));
vi.mock("./useStore.ts", () => ({ usePage: () => true }));

setupDom();

describe("PageRoute", () => {
  it("keeps the database prop across ?peek changes, and its callbacks use the current URL", () => {
    navigate(`/p/${PAGE}?peek=${ROW_A}`);
    render(<PageRoute pageId={PAGE} />);
    act(() => navigate(`/p/${PAGE}?peek=${ROW_B}&x=1`));

    expect(seen.length).toBeGreaterThan(1);
    expect(new Set(seen).size).toBe(1);

    act(() => (seen[0] as DatabaseBody).onOpenRow(ROW_A as Parameters<DatabaseBody["onOpenRow"]>[0]));
    expect(window.location.search).toBe(`?peek=${ROW_A}&x=1`);
  });
});
