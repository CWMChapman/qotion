// @vitest-environment jsdom
import { UserId } from "@tn/core/contracts";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../test/dom.ts";
import { MentionText } from "../inline/Mention.tsx";
import { createMentionSearch } from "./api.ts";

setupDom();

const ME = UserId.parse("01950000-0000-7000-8000-000000000001");
const OTHER = UserId.parse("01950000-0000-7000-8000-000000000002");
const get = vi.fn();

vi.mock("../../../common/api/index.ts", () => ({ api: () => ({ client: { get } }) }));
vi.mock("../../account/index.ts", () => {
  const state = {
    current: { index: 0, user: { userId: "01950000-0000-7000-8000-000000000001" } },
    workspace: { workspace: { id: "01950000-0000-7000-8000-000000000009" } },
  };
  return { accountStore: { getState: () => state }, useAccountStore: (select: (s: unknown) => unknown) => select(state) };
});

const member = (userId: string, name: string): object => ({ userId, name, image: null });

describe("mentions", () => {
  beforeEach(() => {
    get.mockResolvedValue({ members: [member(OTHER, "VO editor"), member(ME, "Me Myself")] });
  });

  it("labels mentions and lists the signed-in user first from one shared fetch", async () => {
    render(
      <>
        <MentionText userId={OTHER} />
        <MentionText userId={ME} />
      </>,
    );
    expect(await screen.findByText("@VO editor")).toBeTruthy();
    const users = await createMentionSearch({ account: 0, pageId: "p" })("");
    expect(users.map((u) => u.name)).toEqual(["Me Myself", "VO editor"]);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("labels someone who joined after the list was fetched, once picked or first rendered", async () => {
    const picked = UserId.parse("01950000-0000-7000-8000-000000000003");
    const remote = UserId.parse("01950000-0000-7000-8000-000000000004");
    const search = createMentionSearch({ account: 0, pageId: "p" });
    await search("");
    get.mockResolvedValueOnce({ users: [{ id: picked, name: "Picked Joiner", image: null }] });
    await search("Pick");
    render(<MentionText userId={picked} />);
    expect(screen.getByText("@Picked Joiner")).toBeTruthy();
    expect((await search("")).map((u) => u.name)).toContain("Picked Joiner");
    get.mockResolvedValue({ members: [member(remote, "Remote Joiner")] });
    render(<MentionText userId={remote} />);
    expect(await screen.findByText("@Remote Joiner")).toBeTruthy();
  });

  it("lists nobody for an account that is not the open one", async () => {
    expect(await createMentionSearch({ account: 1, pageId: "p" })("")).toEqual([]);
  });

  it("does nothing when a user mention is clicked", async () => {
    render(<MentionText userId={OTHER} />);
    const mention = await screen.findByText("@VO editor");
    const before = window.location.href;
    await userEvent.click(mention);
    expect(window.location.href).toBe(before);
    expect(mention.closest("a")).toBeNull();
  });
});
