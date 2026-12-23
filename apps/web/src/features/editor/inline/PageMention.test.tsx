// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PageMentionChip } from "./PageMention.tsx";

vi.mock("./useUnlistedPage.ts", () => ({ useUnlistedPage: () => ({ gone: true }) }));

afterEach(cleanup);

it("drops the alone mark when text is typed into the removed link's block", async () => {
  const { container } = render(
    <div className="bn-editor">
      <div className="bn-inline-content">
        <PageMentionChip pageId="0198c0de-0000-7000-8000-000000000001" />
      </div>
    </div>,
  );
  const gone = (): Element => container.querySelector(".page-mention-gone")!;
  expect(gone().hasAttribute("data-alone")).toBe(true);
  const text = document.createTextNode("typed");
  container.querySelector(".bn-inline-content")!.append(text);
  await waitFor(() => expect(gone().hasAttribute("data-alone")).toBe(false));
  text.remove();
  await waitFor(() => expect(gone().hasAttribute("data-alone")).toBe(true));
});
