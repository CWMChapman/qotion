// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { COVER_GALLERY } from "../common/ui/index.ts";
import { closeTemplates, openTemplates } from "../features/templates/index.ts";
import { setupDom } from "../test/dom.ts";
import { TemplatesHost } from "./TemplatesHost.tsx";

const ids = vi.hoisted(() => ({ user: "01950000-0000-7000-8000-000000000001", ws: "01950000-0000-7000-8000-000000000010", team: "01950000-0000-7000-8000-000000000020" }));
const template = { id: "habit-tracker", version: 1, title: "Habit tracker", description: "Ticks", category: "Personal", icon: "🌱", cover: null, preview: [{ kind: "text", text: "Tick it" }] };

const server = vi.hoisted(() => ({ mcp: true }));
vi.mock("../features/account/index.ts", () => ({
  useAccount: () => ({ accountIndex: 0, userId: ids.user, workspace: { id: ids.ws, slug: "ada", name: "Ada's workspace" } }),
  useMcpAvailable: () => server.mcp,
}));
vi.mock("../features/sidebar/index.ts", () => {
  const state = { teams: [{ id: ids.team, name: "Ada", kind: "personal" }], pages: {} };
  return { sidebarActions: {}, sidebarStore: { subscribe: () => () => undefined, getState: () => state } };
});
vi.mock("./useNewPageTeam.ts", () => ({ useNewPageTeam: () => () => ids.team }));
vi.mock("../common/api/index.ts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  api: () => ({ client: { get: () => Promise.resolve({ templates: [template] }) } }),
}));

setupDom();
const online = vi.spyOn(navigator, "onLine", "get");
beforeEach(() => {
  online.mockReturnValue(true);
  server.mcp = true;
});
afterEach(() => act(closeTemplates));

const button = () => screen.findByRole<HTMLButtonElement>("button", { name: "Use template" });

it("opens and stays open under StrictMode, and names the one place there is", async () => {
  render(<StrictMode><TemplatesHost /></StrictMode>);
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => openTemplates());
  expect((await button()).disabled).toBe(false);
  expect(screen.getByText("Add to Private")).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("closes with the shell", async () => {
  const view = render(<TemplatesHost />);
  act(() => openTemplates());
  await button();
  view.unmount();
  render(<TemplatesHost />);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("cannot be used offline, and says why", async () => {
  render(<TemplatesHost />);
  act(() => openTemplates());
  await button();
  online.mockReturnValue(false);
  act(() => void window.dispatchEvent(new Event("offline")));
  expect((await button()).disabled).toBe(true);
  expect(screen.getByRole("alert").textContent).toContain("offline");
});

it("turns a Notion link into a message for the user's AI app", async () => {
  render(<TemplatesHost />);
  act(() => openTemplates());
  fireEvent.click(screen.getByRole("button", { name: "Import from Notion" }));
  expect(screen.getByRole("link", { name: "Settings → Connections" }).getAttribute("href")).toBe("/u/0/w/ada/settings/connections");
  const input = screen.getByLabelText("Paste the link to your Notion page");
  fireEvent.change(input, { target: { value: "https://acme.notion.site/Plan-0123456789abcdef0123456789abcdef" } });
  expect(screen.getByText(/choose Duplicate/)).toBeTruthy();
  expect(screen.queryByLabelText("Message for your AI app")).toBeNull();
  fireEvent.change(input, { target: { value: "https://www.notion.so/Plan-0123456789abcdef0123456789abcdef" } });
  expect(screen.getByLabelText("Message for your AI app").textContent).toContain(ids.team);
  fireEvent.click(await screen.findByRole("button", { name: "Habit tracker" }));
  expect(screen.queryByLabelText("Paste the link to your Notion page")).toBeNull();
});

it("says what is missing where the server has no connector", () => {
  server.mcp = false;
  render(<TemplatesHost />);
  act(() => openTemplates());
  fireEvent.click(screen.getByRole("button", { name: "Import from Notion" }));
  expect(screen.getByText(/needs a secure address/)).toBeTruthy();
});

it("has the covers the built-in templates use", () => {
  const known = COVER_GALLERY.map((cover) => cover.id);
  expect(["ocean", "sunset", "meadow", "peach", "dusk"].filter((id) => !known.includes(id))).toEqual([]);
});
