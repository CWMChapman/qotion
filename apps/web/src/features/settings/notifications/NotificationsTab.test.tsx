// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DEFAULT_NOTIFICATION_PREFS } from "@tn/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../common/api/index.ts";
import { setupDom } from "../../../test/dom.ts";
import { notificationsApi } from "../../notifications/index.ts";
import { NotificationsTab } from "./NotificationsTab.tsx";

vi.mock("../../account/index.ts", () => {
  const state = {
    current: { index: 0, user: { userId: "01950000-0000-7000-8000-000000000001" } },
    workspace: { workspace: { id: "01950000-0000-7000-8000-000000000010", name: "Acme" } },
  };
  return { useAccountStore: (select: (s: typeof state) => unknown) => select(state) };
});
vi.mock("../../notifications/index.ts", () => ({
  notificationsApi: { getPrefs: vi.fn(), putPrefs: vi.fn(), getPushConfig: vi.fn() },
  isPushSubscribed: () => Promise.resolve(false),
  enablePush: vi.fn(),
  disablePush: vi.fn(),
}));

setupDom();

const stored = (version: number) => ({ prefs: DEFAULT_NOTIFICATION_PREFS, version });

const push = () => screen.getByRole("combobox", { name: "Push notifications" }) as HTMLSelectElement;
const turnPushOff = () => fireEvent.change(push(), { target: { value: "off" } });

describe("NotificationsTab", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  async function open(): Promise<void> {
    vi.mocked(notificationsApi.getPushConfig).mockResolvedValue({ enabled: false, vapidPublicKey: null });
    render(<NotificationsTab />);
    await screen.findByRole("switch", { name: "Mute this workspace" });
  }

  it("a stale save refetches and retries the one change on the new version", async () => {
    vi.mocked(notificationsApi.getPrefs).mockResolvedValueOnce(stored(1)).mockResolvedValueOnce(stored(2));
    vi.mocked(notificationsApi.putPrefs)
      .mockRejectedValueOnce(new ApiError("STALE_VERSION", "Stale version", { status: 409 }))
      .mockImplementation((_ctx, prefs) => Promise.resolve({ prefs, version: 3 }));
    await open();
    turnPushOff();
    await waitFor(() => expect(notificationsApi.putPrefs).toHaveBeenCalledTimes(2));
    expect(vi.mocked(notificationsApi.putPrefs).mock.calls[1]?.slice(1)).toMatchObject([{ push: "off" }, 2]);
    await waitFor(() => expect(push().getAttribute("aria-busy")).toBe("false"));
    expect(push().value).toBe("off");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a stale retry shows the reloaded values and says so", async () => {
    vi.mocked(notificationsApi.getPrefs)
      .mockResolvedValueOnce(stored(1))
      .mockResolvedValueOnce(stored(2))
      .mockResolvedValueOnce({ prefs: { ...DEFAULT_NOTIFICATION_PREFS, push: "all" }, version: 3 });
    vi.mocked(notificationsApi.putPrefs).mockRejectedValue(
      new ApiError("STALE_VERSION", "Stale version", { status: 409 }),
    );
    await open();
    turnPushOff();
    expect((await screen.findByRole("alert")).textContent).toBe("Settings changed elsewhere — reloaded");
    expect(notificationsApi.putPrefs).toHaveBeenCalledTimes(2);
    expect(push().value).toBe("all");
  });

  it("a level select keeps focus while its save runs", async () => {
    vi.mocked(notificationsApi.getPrefs).mockResolvedValue(stored(1));
    vi.mocked(notificationsApi.putPrefs).mockReturnValue(new Promise(() => undefined));
    await open();
    push().focus();
    turnPushOff();
    expect(push().getAttribute("aria-busy")).toBe("true");
    expect(push().disabled).toBe(false);
    expect(document.activeElement).toBe(push());
    fireEvent.change(push(), { target: { value: "all" } });
    expect(notificationsApi.putPrefs).toHaveBeenCalledTimes(1);
  });

  it("the mute row says it pauses push and email but not the Inbox", async () => {
    vi.mocked(notificationsApi.getPrefs).mockResolvedValue(stored(1));
    await open();
    const hintId = screen.getByRole("switch", { name: "Mute this workspace" }).getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(hintId)?.textContent).toBe("Pause push and email from Acme (Inbox still collects)");
  });

  it("muted level selects are disabled and say why", async () => {
    vi.mocked(notificationsApi.getPrefs).mockResolvedValue({ prefs: { ...DEFAULT_NOTIFICATION_PREFS, muted: true }, version: 1 });
    await open();
    for (const name of ["Push notifications", "Email notifications"]) {
      const select = screen.getByRole("combobox", { name }) as HTMLSelectElement;
      expect(select.disabled).toBe(true);
      const hintId = select.getAttribute("aria-describedby") ?? "";
      expect(document.getElementById(hintId)?.textContent).toBe("Off while this workspace is muted");
    }
  });

  it("a failed load shows a banner whose Retry loads the rows", async () => {
    vi.mocked(notificationsApi.getPrefs).mockRejectedValueOnce(new Error("boom")).mockResolvedValue(stored(1));
    vi.mocked(notificationsApi.getPushConfig).mockResolvedValue({ enabled: false, vapidPublicKey: null });
    render(<NotificationsTab />);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("switch", { name: "Daily digest" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Enable" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
