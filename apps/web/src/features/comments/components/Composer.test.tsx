// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../test/dom.ts";
import { type CommentBody, type MentionableUser, UserId } from "@tn/core/contracts";
import { Composer } from "./Composer.tsx";
import { loadDraft } from "./drafts.ts";
import { insertMention } from "./composerText.ts";

setupDom();

const ANNA: MentionableUser = { id: UserId.parse("01950000-0000-7000-8000-000000000001"), name: "Anna", image: null };
const ANN_BO: MentionableUser = { id: UserId.parse("01950000-0000-7000-8000-000000000002"), name: "Ann Bo", image: null };

function renderComposer(items: readonly MentionableUser[] = [ANNA]) {
  const onSubmit = vi.fn<(body: CommentBody) => Promise<boolean> | void>();
  const onCancel = vi.fn<() => void>();
  const onQuery = vi.fn<(q: string) => void>();
  render(
    <Composer
      placeholder="Reply"
      submitLabel="Send"
      nameOf={(id) => (id === ANNA.id ? "Anna" : "Ann Bo")}
      mentions={{ items, onQuery }}
      onSubmit={onSubmit}
      onCancel={onCancel}
    />,
  );
  return { onSubmit, onCancel, onQuery, box: screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Reply" }) };
}

describe("Composer mentions", () => {
  it("inserts the chosen mention on Enter and submits it as a mention span", async () => {
    const user = userEvent.setup();
    const { box, onSubmit, onQuery } = renderComposer();

    await user.type(box, "@an");
    expect(onQuery).toHaveBeenLastCalledWith("an");
    expect(screen.getByRole("option", { name: "Anna" })).not.toBeNull();

    await user.keyboard("{Enter}");
    expect(box.value).toBe("@Anna ");
    expect(screen.queryByRole("listbox")).toBeNull();

    // Deleting the trailing space leaves a picked mention, not a query: no member search for it.
    onQuery.mockClear();
    await user.keyboard("{Backspace}");
    expect(onQuery).not.toHaveBeenCalled();

    await user.keyboard("{Enter}");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const body = onSubmit.mock.calls[0]?.[0];
    expect(body?.spans[0]).toEqual({ type: "mention", userId: ANNA.id });
  });

  it("keeps both mentions when the second is typed after clicking inside the first", async () => {
    const user = userEvent.setup();
    const { box, onSubmit } = renderComposer([ANNA, ANN_BO]);

    await user.type(box, "hi @bo{Enter}there");
    await user.pointer({ target: box, offset: "hi @Ann ".length, keys: "[MouseLeft]" });
    expect(box.selectionStart).toBe("hi @Ann Bo".length);
    await user.keyboard(" @anna{Enter}");
    expect(box.value).toBe("hi @Ann Bo @Anna there");
    expect(box.selectionStart).toBe("hi @Ann Bo @Anna ".length);

    await user.keyboard("{Enter}");
    const mentioned = onSubmit.mock.calls[0]?.[0].spans.flatMap((s) => (s.type === "mention" ? [s.userId] : []));
    expect(mentioned).toEqual([ANN_BO.id, ANNA.id]);
  });

  it("adds no space before a line break, and the caret stays on its line", () => {
    const result = insertMention(
      { text: "@an\nnext", mentions: [] },
      { trigger: { start: 0, query: "an" }, caret: 3, user: { userId: ANNA.id, name: "Anna" } },
    );
    expect(result.draft.text).toBe("@Anna\nnext");
    expect(result.caret).toBe("@Anna".length);
  });

  it("steps over a mention with the arrows and deletes it whole", async () => {
    const user = userEvent.setup();
    const { box } = renderComposer([ANN_BO]);

    await user.type(box, "hi @bo{Enter}");
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(box.selectionStart).toBe("hi ".length);
    await user.keyboard("{ArrowRight}");
    expect(box.selectionStart).toBe("hi @Ann Bo".length);
    await user.keyboard("{Backspace}");
    expect(box.value).toBe("hi  ");
  });

  it("lists mentions only in the focused box when two share a draft", async () => {
    const user = userEvent.setup();
    const { box } = renderComposer();
    await user.type(box, "@an");
    window.sessionStorage.setItem("tn.comment-draft.shared", JSON.stringify({ text: "@an", mentions: [] }));
    render(
      <Composer
        placeholder="Other"
        submitLabel="Send"
        start={{ draftKey: "shared" }}
        nameOf={() => "Anna"}
        mentions={{ items: [ANNA], onQuery: () => undefined }}
        onSubmit={() => undefined}
      />,
    );
    expect(screen.getAllByRole("listbox")).toHaveLength(1);
  });

  it("closes the popover on Escape without clearing the text", async () => {
    const user = userEvent.setup();
    const { box, onCancel } = renderComposer();

    await user.type(box, "@an");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(box.value).toBe("@an");
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("moves the selection with the arrow keys", async () => {
    const user = userEvent.setup();
    const { box } = renderComposer([ANNA, ANN_BO]);

    await user.type(box, "@a");
    expect(screen.getByRole("option", { name: "Anna" }).getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("option", { name: "Ann Bo" }).getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("option", { name: "Anna" }).getAttribute("aria-selected")).toBe("true");
  });

  it("narrows a list that is older than the typed query, and shows none for a bare @", async () => {
    const user = userEvent.setup();
    const { box } = renderComposer([ANNA, ANN_BO]);

    await user.type(box, "@");
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.type(box, "ann ");
    await user.type(box, "@bo");
    expect(screen.queryByRole("option", { name: "Anna" })).toBeNull();
    await user.keyboard("{Enter}");
    expect(box.value).toBe("@ann @Ann Bo ");
  });

  it("does not send on the Enter that accepts an input method's candidate", () => {
    const { box, onSubmit } = renderComposer();
    fireEvent.change(box, { target: { value: "nihon" } });
    fireEvent.keyDown(box, { key: "Enter", isComposing: true });
    fireEvent.keyDown(box, { key: "Enter", keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(box.value).toBe("nihon");
  });

  it("clears on send and puts the text back when the send fails", async () => {
    const user = userEvent.setup();
    const { box, onSubmit } = renderComposer();
    let finish: (sent: boolean) => void = () => undefined;
    onSubmit.mockReturnValue(new Promise<boolean>((resolve) => (finish = resolve)));

    await user.type(box, "keep me{Enter}");
    expect(box.value).toBe("");
    await act(async () => finish(false));
    expect(box.value).toBe("keep me");
  });

  it("says why a draft over the mention limit cannot be sent", () => {
    window.sessionStorage.setItem(
      "tn.comment-draft.many",
      JSON.stringify({ text: "@Anna ".repeat(21), mentions: Array.from({ length: 21 }, () => ({ userId: ANNA.id, name: "Anna" })) }),
    );
    render(
      <Composer
        placeholder="Reply"
        submitLabel="Send"
        start={{ draftKey: "many" }}
        nameOf={() => "Anna"}
        mentions={{ items: [], onQuery: () => undefined }}
        onSubmit={() => undefined}
      />,
    );
    expect(screen.getByRole("alert").textContent).toBe("Comments can mention up to 20 people");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Send" }).disabled).toBe(true);
  });

  it("ignores a stored draft whose mentions are malformed", () => {
    window.sessionStorage.setItem("tn.comment-draft.bad", JSON.stringify({ text: "old", mentions: [{ id: 1 }] }));
    expect(loadDraft("bad")).toBeNull();
  });
});
