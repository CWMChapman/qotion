// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { PageId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../test/dom.ts";
import { ActivityPanel } from "./ActivityPanel.tsx";
import { activityApi } from "./api.ts";

setupDom();

vi.mock("../../account/index.ts", () => ({
  useAccount: () => ({ accountIndex: 0, userId: "u", workspace: { id: "w" } }),
}));

describe("ActivityPanel", () => {
  it("renders a comment's quoted page text as plain text, never markup", async () => {
    const quote = "<img src=x onerror=alert(1)>";
    vi.spyOn(activityApi, "list").mockResolvedValue({
      items: [{ seq: 1, at: "2026-12-10T00:00:00.000Z", verb: "comment.created", actor: { kind: "system", userId: null, name: null, clientName: null }, quote }],
      nextBefore: null,
    });
    render(<ActivityPanel pageId={PageId.parse("01950000-0000-7000-8000-000000000001")} onClose={() => {}} />);
    expect(await screen.findByText(`on “${quote}”`)).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
  });
});
