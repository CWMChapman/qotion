// Core CUJ 14: OAuth grant per workspace, read and write tools, permissions, revoke through Settings.
// Sign-in resume, consent copy, create_database/create_pages, activity attribution and a read of an API token: cuj/07.
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { OAuthClientInformationMixed } from "@modelcontextprotocol/sdk/shared/auth.js";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { seedMember } from "../helpers/seed.ts";
import {
  CLIENT_NAME,
  MemoryOAuthProvider,
  bearerTransport,
  callTool,
  captureAuthCode,
  newClient,
  oauthTransport,
  type Json,
} from "../helpers/mcp.ts";

const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
const headers = (u: SignedIn) => ({
  Origin: origin,
  "X-TN-Account": String(u.accountIndex),
  "X-TN-User": u.userId,
  "X-TN-Mutation-Id": randomUUID(),
});

async function post<T>(page: Page, user: SignedIn, { path, data }: { path: string; data: object }): Promise<T> {
  const res = await page.request.post(`/api/v1${path}`, { headers: headers(user), data });
  expect(res.ok(), `${path} ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

/** Runs the OAuth flow of an MCP client in a signed-in browser page, granting only the named workspaces. */
// Dynamic registration is limited to 10 an hour per IP and every spec on a host shares it, so one registered
// client serves both users; MCP_CLIENT_ID reuses an earlier registration (redirect = the helper's callback).
let registered: OAuthClientInformationMixed | undefined =
  !process.env["MCP_CLIENT_ID"] ? undefined : { client_id: process.env["MCP_CLIENT_ID"] };

async function connect(page: Page, grant: string[]): Promise<Client> {
  const provider = new MemoryOAuthProvider();
  if (registered !== undefined) provider.saveClientInformation(registered);
  const transport = oauthTransport(provider);
  const refused: unknown = await newClient()
    .connect(transport)
    .then(() => null, (err: unknown) => err);
  const url = provider.authorizationUrl;
  if (url === null) throw new Error(`no authorization requested: ${String(refused)}`);
  const callback = await captureAuthCode(page);
  await page.goto(url.href);
  await expect(page.getByText(`${CLIENT_NAME} wants`)).toBeVisible();
  const boxes = page.getByRole("checkbox");
  await expect(boxes.first()).toBeVisible();
  for (const box of await boxes.all()) await box.uncheck();
  for (const name of grant) await page.getByRole("checkbox", { name, exact: true }).check();
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await transport.finishAuth(await callback.code);
  registered = provider.clientInformation();
  const client = newClient();
  await client.connect(oauthTransport(provider));
  return logged(client);
}

/** With MCP_LOG set, every tool call of `client` and its answer is appended to that file. */
function logged(client: Client, who = ""): Client {
  const file = process.env["MCP_LOG"];
  if (file === undefined) return client;
  const call = client.callTool.bind(client);
  client.callTool = async (...args: Parameters<Client["callTool"]>) => {
    const line = (out: unknown) => appendFileSync(file, `${who} > ${JSON.stringify(args[0])}\n< ${JSON.stringify(out).slice(0, 1500)}\n`);
    try {
      const res = await call(...args);
      line({ isError: res.isError ?? false, result: res.structuredContent ?? res.content });
      return res;
    } catch (err) {
      line({ thrown: String(err) });
      throw err;
    }
  };
  return client;
}

/** "ok" or the error text of a tool call, so a refusal can be asserted. */
async function attempt(client: Client, name: string, args: Json): Promise<string> {
  try {
    const res = await client.callTool({ name, arguments: args });
    return res.isError === true ? `error ${JSON.stringify(res.content)}` : "ok";
  } catch (err) {
    return `error ${String(err)}`;
  }
}

const idsOf = (res: Json, key: string): string[] => (res[key] as { id: string }[]).map((x) => x.id);

async function createToken(page: Page, slugPath: string, { name, access }: { name: string; access: "read" | "read_write" }): Promise<string> {
  await page.goto(`${slugPath}/settings/api-tokens`);
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "New token" }).click();
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByLabel("Access").selectOption(access);
  await dialog.getByRole("button", { name: "Create token" }).click();
  const token = (await dialog.locator(".token-dialog__secret").textContent()) ?? "";
  expect(token).toMatch(/^tn_pat_/);
  await dialog.getByRole("button", { name: "Done" }).click();
  return token;
}

/**
 * Presses the row's Revoke, and the confirmation's Revoke when the build asks for one, then waits for the
 * server to accept the DELETE: the settings row leaves optimistically, before the revocation commits.
 */
async function revoke(page: Page, path: RegExp): Promise<void> {
  const deleted = page.waitForResponse((res) => res.request().method() === "DELETE" && path.test(new URL(res.url()).pathname));
  await page.getByRole("button", { name: "Revoke" }).first().click();
  // Named by its question: Settings is itself a dialog.
  const confirm = page.getByRole("dialog", { name: /\?$/ }).getByRole("button", { name: "Revoke" });
  await confirm.click({ timeout: 3_000 }).catch(() => undefined);
  const res = await deleted;
  expect(res.ok(), `revoke ${res.status()}`).toBe(true);
}

type Sealed = { name: string; teamId: string; pageId: string; title: string };
type RoundTrip = { page: Page; user: SignedIn; workspaceId: string; teamId: string; r: string };

/** list teams → create in a team and in Private → archive → restore; also makes a closed team with one page. */
async function teamspaceRoundTrip(client: Client, { page, user, workspaceId, teamId, r }: RoundTrip): Promise<Sealed> {
  // Teamspaces: list, create in a team and in Private, archive, restore to the same place.
  const closedName = `Sealed ${r}`;
  const { team: closed } = await post<{ team: { id: string } }>(page, user, {
    path: `/workspaces/${workspaceId}/teams`,
    data: { name: closedName, visibility: "closed" },
  });
  type Team = { id: string; name: string; kind: string; is_member: boolean; members?: { name: string }[] };
  const teams = (await callTool(client, "get_teams", { include_members: true }))["teams"] as Team[];
  expect(teams.find((t) => t.id === closed.id)).toMatchObject({ is_member: true, members: [{ name: `Ann ${r}` }] });
  const topIds = async (): Promise<string[]> => idsOf(await callTool(client, "list_pages", { team_id: teamId, limit: 100 }), "pages");
  const [inTeam = ""] = idsOf(await callTool(client, "create_pages", { parent: { team_id: teamId }, pages: [{ title: `Restorable ${r}` }] }), "pages");
  const before = await topIds();
  expect(before).toContain(inTeam);
  await callTool(client, "archive_pages", { page_ids: [inTeam] });
  expect(await topIds()).not.toContain(inTeam);
  const restored = await callTool(client, "restore_pages", { page_ids: [inTeam] });
  expect(restored["results"]).toEqual([{ id: inTeam, restored: true, restored_to: "original" }]);
  expect(await topIds()).toEqual(before);
  expect((await callTool(client, "fetch", { id: inTeam }))["team"]).toMatchObject({ id: teamId });
  const [mine = ""] = idsOf(await callTool(client, "create_pages", { parent: { private: true }, pages: [{ title: `Mine ${r}` }] }), "pages");
  expect((await callTool(client, "fetch", { id: mine }))["team"]).toMatchObject({ kind: "personal" });
  const [secretId = ""] = idsOf(await callTool(client, "create_pages", { parent: { team_id: closed.id }, pages: [{ title: `Secret ${r}` }] }), "pages");

  return { name: closedName, teamId: closed.id, pageId: secretId, title: `Secret ${r}` };
}

/** A closed team the caller is not in does not exist for them. */
async function expectSealedInvisible(clientB: Client, sealed: Sealed): Promise<void> {
  // A closed team B is not in does not exist for B.
  for (const [tool, args] of [["get_teams", { include_members: true }], ["list_workspaces", {}]] as const) {
    const seen = JSON.stringify(await callTool(clientB, tool, args));
    expect(seen, tool).not.toContain(sealed.name);
    expect(seen, tool).not.toContain(sealed.teamId);
  }
  expect(await attempt(clientB, "list_pages", { team_id: sealed.teamId })).toMatch(/error/);
  expect(await attempt(clientB, "list_pages", { parent_page_id: sealed.pageId })).toMatch(/error/);
  expect(await attempt(clientB, "create_pages", { parent: { team_id: sealed.teamId }, pages: [{ title: "nope" }] })).toMatch(/error/);
  expect(await attempt(clientB, "fetch", { id: sealed.pageId })).toMatch(/error/);
  expect((await callTool(clientB, "search", { query: sealed.title, team_id: sealed.teamId }))["results"]).toEqual([]);
}

test.use({ viewport: { width: 1300, height: 850 } });

test("CUJ 14: grant, read and write tools, permissions, revoke connection and tokens", async ({ page, context, browser }) => {
  test.setTimeout(420_000);
  const r = randomBytes(3).toString("hex");
  const a = await signIn(context, { email: `core14-a-${r}@test.local`, name: `Ann ${r}` });
  const wsName = `Agents ${r}`;
  const otherName = `Other ${r}`;
  const { workspace } = await post<{ workspace: { id: string; slug: string } }>(page, a, { path: "/workspaces", data: { name: wsName } });
  const { workspace: other } = await post<{ workspace: { id: string; slug: string } }>(page, a, { path: "/workspaces", data: { name: otherName } });
  const emailB = `core14-b-${r}@test.local`;
  await seedMember(context.request, { workspaceSlug: workspace.slug, email: emailB, name: `Ben ${r}`, role: "member" });
  const base = `/u/${a.accountIndex}/w/${workspace.slug}`;

  // A private page of A, made in the UI.
  await page.goto(base);
  await page.getByRole("button", { name: "New page", exact: true }).first().click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  await page.getByLabel("Page title").fill(`Private ${r}`);
  await expect(page.locator(".sidebar").getByRole("link", { name: `Private ${r}` })).toBeVisible();
  const privateId = new URL(page.url()).pathname.split("/").at(-1) ?? "";

  const client = await connect(page, [wsName]);
  const spaces = (await callTool(client, "list_workspaces", {}))["workspaces"] as { id: string; teams: { id: string; name: string }[] }[];
  expect(spaces.map((s) => s.id)).toEqual([workspace.id]);
  const team = spaces[0]?.teams.find((t) => t.name === "General");
  expect(team).toBeTruthy();
  expect(await attempt(client, "create_pages", { workspace_id: other.id, parent: { team_id: team?.id }, pages: [{ title: "x" }] })).toMatch(/error/);
  expect(await attempt(client, "list_users", { workspace_id: other.id })).toMatch(/error/);

  // Write: page with body, then read it back with fetch and search.
  const made = await callTool(client, "create_pages", {
    parent: { team_id: team?.id },
    pages: [{ title: `Agent page ${r}`, content: `first line word${r}` }, { title: `Folder ${r}` }],
  });
  const [pageId = "", folderId = ""] = idsOf(made, "pages");
  await page.goto(`${base}/p/${pageId}`);
  const title = page.getByLabel("Page title");
  const editor = page.locator(".page-body .bn-editor");
  await expect(title).toHaveValue(`Agent page ${r}`);
  await expect(editor).toContainText(`word${r}`);
  const fetched = await callTool(client, "fetch", { id: pageId });
  expect(fetched["markdown"]).toContain(`word${r}`);
  // Soft: indexing is a background job, and the rest of the flow does not depend on it.
  await expect
    .configure({ soft: true })
    .poll(async () => ((await callTool(client, "search", { query: `word${r}` }))["results"] as { id: string }[]).map((x) => x.id), { timeout: 60_000 })
    .toContain(pageId);
  const users = (await callTool(client, "list_users", {}))["users"] as { name: string }[];
  expect(users.map((u) => u.name).sort()).toEqual([`Ann ${r}`, `Ben ${r}`]);

  // update_page and create_comment show up on the open page without a reload.
  await callTool(client, "update_page", { page_id: pageId, title: `Renamed ${r}`, content: { mode: "append", markdown: `appended more${r}` } });
  await expect.soft(editor, "update_page body appears live").toContainText(`more${r}`, { timeout: 20_000 });
  await expect.soft(title, "update_page title appears live").toHaveValue(`Renamed ${r}`, { timeout: 20_000 });
  await callTool(client, "create_comment", { page_id: pageId, body: `agent says note${r}` });
  await page.getByRole("main").getByRole("button", { name: "Comments", exact: true }).click();
  await expect.soft(page.getByRole("complementary", { name: "Comments" }), "agent comment visible").toContainText(`note${r}`);
  expect(JSON.stringify(await callTool(client, "get_comments", { page_id: pageId }))).toContain(`note${r}`);

  // Database schema, views and filtered query.
  const db = await callTool(client, "create_database", {
    parent: { team_id: team?.id },
    title: `Tasks ${r}`,
    properties: [{ name: "Stage", type: "select", options: [{ name: "Open" }, { name: "Shut" }] }],
  });
  const dbId = db["id"] as string;
  await callTool(client, "create_pages", {
    parent: { database_id: dbId },
    pages: [{ title: "r-open", properties: { Stage: "Open" } }, { title: "r-shut", properties: { Stage: "Shut" } }],
  });
  const queried = await callTool(client, "query_database", {
    database_id: dbId,
    filter: { operator: "and", filters: [{ property: "Stage", operator: "enum_is", value: "Open" }] },
  });
  expect((queried["rows"] as { title: string }[]).map((x) => x.title)).toEqual(["r-open"]);
  await callTool(client, "update_database_schema", { database_id: dbId, add: [{ name: "Points", type: "number" }] }).catch(
    (err: unknown) => expect.soft(String(err), "update_database_schema add").toBe(""),
  );
  await callTool(client, "create_view", { database_id: dbId, name: "Open only", type: "table", filter: { operator: "and", filters: [{ property: "Stage", operator: "enum_is", value: "Open" }] } });
  await page.goto(`${base}/p/${dbId}`);
  await page.getByRole("tab", { name: "Open only" }).click();
  await expect(page.locator(".t-row.t-body")).toHaveCount(1);
  await expect(page.locator(".t-row.t-body")).toContainText("r-open");

  // move_pages and archive_pages are reflected in the open app.
  await callTool(client, "move_pages", { page_ids: [pageId], new_parent: { page_id: folderId } });
  await page.goto(`${base}/p/${pageId}`);
  await expect(page.locator(".topbar, header").first()).toContainText(`Folder ${r}`);
  await callTool(client, "archive_pages", { page_ids: [pageId] });
  await expect.soft(page.getByRole("region", { name: "Trashed page notice" }), "archived page shows trash banner live").toBeVisible({ timeout: 20_000 });

  const sealed = await teamspaceRoundTrip(client, { page, user: a, workspaceId: workspace.id, teamId: team?.id ?? "", r });

  // Member B: no access to A's private page through MCP; read-only token cannot write.
  const ctxB = await browser.newContext({ viewport: { width: 1300, height: 850 } });
  const b = await signIn(ctxB, { email: emailB, name: `Ben ${r}` });
  const pageB = await ctxB.newPage();
  const clientB = await connect(pageB, [wsName]);
  expect(await attempt(clientB, "fetch", { id: privateId })).toMatch(/error/);
  expect(await attempt(clientB, "update_page", { page_id: privateId, title: "pwned" })).toMatch(/error/);
  expect(JSON.stringify(await callTool(clientB, "search", { query: `Private ${r}` }))).not.toContain(privateId);

  await expectSealedInvisible(clientB, sealed);

  const roToken = await createToken(pageB, `/u/${b.accountIndex}/w/${workspace.slug}`, { name: "ro", access: "read" });
  const ro = newClient();
  await ro.connect(bearerTransport(roToken));
  expect(await attempt(ro, "fetch", { id: folderId })).toBe("ok");
  expect(await attempt(ro, "create_pages", { parent: { team_id: team?.id }, pages: [{ title: "nope" }] })).toMatch(/error/);

  // Removing B from the workspace cuts B's connection and token.
  const members = (await (await page.request.get(`/api/v1/workspaces/${workspace.id}/members`, { headers: headers(a) })).json()) as {
    members: { userId: string }[];
  };
  expect(members.members.map((m) => m.userId)).toContain(b.userId);
  const removed = await page.request.delete(`/api/v1/workspaces/${workspace.id}/members/${b.userId}`, { headers: headers(a), data: {} });
  expect(removed.ok(), `remove ${removed.status()}`).toBe(true);
  expect(await attempt(clientB, "fetch", { id: folderId })).toMatch(/error/);
  expect(await attempt(ro, "fetch", { id: folderId })).toMatch(/error/);

  // A revokes the API token and then the connection in Settings.
  const rwToken = await createToken(page, base, { name: "rw", access: "read_write" });
  const rw = newClient();
  await rw.connect(bearerTransport(rwToken));
  expect(await attempt(rw, "fetch", { id: folderId })).toBe("ok");
  await revoke(page, /\/api-tokens\/[^/]+$/);
  await expect(page.getByRole("button", { name: "Revoke" })).toHaveCount(0);
  expect(await attempt(rw, "fetch", { id: folderId }), "revoked API token").toMatch(/error/);

  await page.goto(`${base}/settings/connections`);
  await expect(page.getByText(CLIENT_NAME)).toBeVisible();
  await revoke(page, /\/me\/mcp-grants\/[^/]+$/);
  await expect(page.getByText("No connected apps.")).toBeVisible();
  expect(await attempt(client, "fetch", { id: folderId }), "revoked OAuth access token").toMatch(/error/);
  await ctxB.close();
});

const firstPage = (res: Json): string => idsOf(res, "pages")[0] ?? "";

type Talk = { page: Page; user: SignedIn; workspace: { id: string; slug: string }; teamId: string; r: string };

/** A quoted thread with a reply survives archive and restore, and the app shows it. */
async function commentThreadsCarry(alice: Client, { page, user, workspace, teamId, r }: Talk): Promise<void> {
  // Comment threads: quoted text, reply, kept across trash and restore, shown in the app.
  const talk = firstPage(await callTool(alice, "create_pages", { workspace_id: workspace.id, parent: { team_id: teamId }, pages: [{ title: `Talk ${r}`, content: `alpha quoted${r} omega` }] }));
  const started = await callTool(alice, "create_comment", { page_id: talk, quote_text: `quoted${r}`, body: `first ${r}` });
  await callTool(alice, "create_comment", { page_id: talk, thread_id: started["thread_id"] as string, body: `reply ${r}` });
  type Thread = { id: string; anchor_kind: string; quote: string | null; block_id: string | null; comments: { text_markdown: string }[] };
  const threads = async () => (await callTool(alice, "get_comments", { page_id: talk }))["threads"] as Thread[];
  const before = await threads();
  expect(before).toMatchObject([{ id: started["thread_id"], anchor_kind: "range", quote: `quoted${r}`, comments: [{ text_markdown: `first ${r}` }, { text_markdown: `reply ${r}` }] }]);
  await callTool(alice, "archive_pages", { page_ids: [talk] });
  await callTool(alice, "restore_pages", { page_ids: [talk] });
  expect(await threads()).toEqual(before);
  await page.goto(`/u/${user.accountIndex}/w/${workspace.slug}/p/${talk}`);
  await page.getByRole("main").getByRole("button", { name: "Comments", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Comments" });
  await expect(panel).toContainText(`reply ${r}`);
  await expect(panel).toContainText(`quoted${r}`);
  const shot = process.env["MCP_SHOT"];
  if (shot !== undefined) await page.screenshot({ path: shot });
}

const MISSING_ID = "01900000-0000-7000-8000-000000000000";

type Probe = [tool: string, args: (id: string) => Json, id: string];

/** The refusal of a call, with the id blanked. `restore_pages` reports it per item in an answer that succeeds. */
async function refusal(client: Client, tool: string, { args, id }: { args: Json; id: string }): Promise<string> {
  if (tool !== "restore_pages") return (await attempt(client, tool, args)).replaceAll(id, "<id>");
  const [first] = (await callTool(client, tool, args))["results"] as { error?: object }[];
  return `${first?.error === undefined ? "ok" : "error"} ${JSON.stringify(first?.error)}`.replaceAll(id, "<id>");
}

async function expectLikeMissing(client: Client, [tool, args, id]: Probe, secret: string): Promise<void> {
  const label = `${tool} ${JSON.stringify(args(id))}`;
  const real = await refusal(client, tool, { args: args(id), id });
  expect(real, label).toMatch(/^error/);
  expect(real, label).not.toContain(secret);
  expect(real, `${label}: refused on input, so nothing was probed`).not.toContain("Invalid tool input");
  expect(real, `${label}: a hidden id and a missing one answer alike`).toBe(await refusal(client, tool, { args: args(MISSING_ID), id: MISSING_ID }));
}

type Foreign = { page: Page; pageB: Page; user: SignedIn; emailB: string; workspaces: [Workspace, Workspace]; own: string; secret: string };
type Workspace = { id: string; slug: string; name: string };

/** Ids hidden in a second granted workspace, mixed into calls about the first. */
async function expectHiddenAcrossWorkspaces(alice: Client, { page, pageB, user, emailB, workspaces: [one, two], own, secret }: Foreign): Promise<void> {
  await seedMember(page.request, { workspaceSlug: two.slug, email: emailB, role: "member" });
  const { team } = await post<{ team: { id: string } }>(page, user, { path: `/workspaces/${two.id}/teams`, data: { name: `Far ${secret}`, visibility: "closed" } });
  const far = firstPage(await callTool(alice, "create_pages", { workspace_id: two.id, parent: { team_id: team.id }, pages: [{ title: `Far ${secret}` }] }));
  const farDb = (await callTool(alice, "create_database", { workspace_id: two.id, parent: { team_id: team.id }, title: `Far db ${secret}`, properties: [] }))["id"] as string;
  const farView = ((await callTool(alice, "fetch", { id: farDb }))["views"] as { id: string }[])[0]?.id ?? "";
  const both = await connect(pageB, [one.name, two.name]);
  const mine = (await callTool(both, "create_database", { parent: { page_id: own }, title: "mine", properties: [] }))["id"] as string;
  const mineView = ((await callTool(both, "fetch", { id: mine }))["views"] as { id: string }[])[0]?.id ?? "";
  const probes: Probe[] = [
    ["archive_pages", (id) => ({ page_ids: [own, id] }), far],
    ["move_pages", (id) => ({ page_ids: [own, id], new_parent: { page_id: own } }), far],
    ["move_pages", (id) => ({ page_ids: [own], new_parent: { page_id: id } }), far],
    ["query_database", (id) => ({ database_id: mine, view_id: id }), farView],
    ["query_database", (id) => ({ database_id: id, view_id: mineView }), farDb],
  ];
  for (const probe of probes) await expectLikeMissing(both, probe, secret);
  expect((await callTool(both, "fetch", { id: own }))["in_trash"], "a refused batch applies nothing").toBeUndefined();
}


test("CUJ 14: closed teams stay invisible to MCP, grants span workspaces, comment threads carry", async ({ page, context, browser }) => {
  test.setTimeout(420_000);
  const r = randomBytes(3).toString("hex");
  const a = await signIn(context, { email: `mcpx-a-${r}@test.local`, name: `Ada ${r}` });
  type Ws = { workspace: { id: string; slug: string } };
  const { workspace: one } = await post<Ws>(page, a, { path: "/workspaces", data: { name: `One ${r}` } });
  const { workspace: two } = await post<Ws>(page, a, { path: "/workspaces", data: { name: `Two ${r}` } });
  const emailB = `mcpx-b-${r}@test.local`;
  // An admin, not a plain member: the workspace role must not open a closed team.
  await seedMember(context.request, { workspaceSlug: one.slug, email: emailB, name: `Bo ${r}`, role: "admin" });
  const ctxB = await browser.newContext({ viewport: { width: 1300, height: 850 } });
  const b = await signIn(ctxB, { email: emailB, name: `Bo ${r}` });

  const alice = await connect(page, [`One ${r}`, `Two ${r}`]);

  // Multi-workspace grant.
  const spaces = (await callTool(alice, "list_workspaces", {}))["workspaces"] as { id: string; teams: { id: string; name: string }[] }[];
  expect(spaces.map((s) => s.id).sort()).toEqual([one.id, two.id].sort());
  const generalOf = (id: string) => spaces.find((s) => s.id === id)?.teams.find((t) => t.name === "General")?.id ?? "";
  expect(await attempt(alice, "get_teams", {})).toContain("specify workspace_id");
  const teamsTwo = idsOf(await callTool(alice, "get_teams", { workspace_id: two.id }), "teams");
  expect(teamsTwo).toContain(generalOf(two.id));
  expect(teamsTwo).not.toContain(generalOf(one.id));
  expect(await attempt(alice, "list_pages", { workspace_id: two.id, team_id: generalOf(one.id) })).toMatch(/error/);
  expect(await attempt(alice, "create_pages", { workspace_id: two.id, parent: { team_id: generalOf(one.id) }, pages: [{ title: "x" }] })).toMatch(/error/);
  const inTwo = firstPage(await callTool(alice, "create_pages", { workspace_id: two.id, parent: { team_id: generalOf(two.id) }, pages: [{ title: `Second ${r}` }] }));
  expect((await callTool(alice, "fetch", { id: inTwo }))["workspace_id"]).toBe(two.id);

  // A closed team B belonged to and left, holding a page, a database with a row and a view, and trash.
  const secret = `zebra${r}`;
  const { team } = await post<{ team: { id: string } }>(page, a, { path: `/workspaces/${one.id}/teams`, data: { name: `Vault ${secret}`, visibility: "closed" } });
  await post(page, a, { path: `/workspaces/${one.id}/teams/${team.id}/members`, data: { userId: b.userId, role: "member" } });
  const pageB = await ctxB.newPage();
  const bob = await connect(pageB, [`One ${r}`]);
  const make = async (parent: object, title: string) =>
    idsOf(await callTool(alice, "create_pages", { workspace_id: one.id, parent, pages: [{ title, content: `body ${secret}` }] }), "pages")[0] ?? "";
  const hidden = await make({ team_id: team.id }, `Plan ${secret}`);
  const child = await make({ page_id: hidden }, `Child ${secret}`);
  const gone = await make({ team_id: team.id }, `Gone ${secret}`);
  const hiddenDb = (await callTool(alice, "create_database", { workspace_id: one.id, parent: { team_id: team.id }, title: `Ledger ${secret}`, properties: [{ name: `Col ${secret}`, type: "text" }] }))["id"] as string;
  const hiddenRow = firstPage(await callTool(alice, "create_pages", { parent: { database_id: hiddenDb }, pages: [{ title: `Row ${secret}` }] }));
  const hiddenView = ((await callTool(alice, "fetch", { id: hiddenDb }))["views"] as { id: string }[])[0]?.id ?? "";
  const thread = await callTool(alice, "create_comment", { page_id: hidden, body: `note ${secret}` });
  expect((await callTool(bob, "fetch", { id: hidden }))["title"], "member reads it").toBe(`Plan ${secret}`);
  await callTool(alice, "archive_pages", { page_ids: [gone] });
  const left = await page.request.delete(`/api/v1/workspaces/${one.id}/teams/${team.id}/members/${b.userId}`, { headers: headers(a), data: {} });
  expect(left.ok(), `leave ${left.status()}`).toBe(true);

  // An open database that relates to the closed one: the link must not carry the hidden title.
  const open = (await callTool(alice, "create_database", {
    workspace_id: one.id,
    parent: { team_id: generalOf(one.id) },
    title: `Open ${r}`,
    properties: [{ name: "Link", type: "relation", relation: { target_database_id: hiddenDb } }],
  }))["id"] as string;
  const openRow = firstPage(await callTool(alice, "create_pages", { parent: { database_id: open }, pages: [{ title: "pointer", properties: { Link: [hiddenRow] } }] }));
  expect(JSON.stringify(await callTool(alice, "fetch", { id: openRow }))).toContain(`Row ${secret}`);

  const general = generalOf(one.id);
  const own = firstPage(await callTool(bob, "create_pages", { parent: { team_id: general }, pages: [{ title: `Bo's ${r}` }] }));

  // Reads that answer: nothing of the closed team in any of them.
  const reads: [string, Json][] = [
    ["list_workspaces", {}],
    ["get_teams", { include_members: true }],
    ["search", { query: secret, include_trashed: true }],
    ["search", { query: secret, team_id: team.id, include_trashed: true }],
    ["list_pages", { team_id: general, limit: 100 }],
    ["fetch", { id: openRow }],
    ["fetch", { id: open }],
    ["query_database", { database_id: open }],
  ];
  for (const [tool, args] of reads) {
    // The query string is echoed by nothing, so any hit on the secret is a leak.
    const res = await bob.callTool({ name: tool, arguments: args });
    const seen = JSON.stringify(res);
    // A refused call would pass the leak checks vacuously.
    expect(res.isError ?? false, `${tool} answered: ${seen}`).toBe(false);
    expect(res.structuredContent, tool).toBeTruthy();
    expect(seen, `${tool} ${JSON.stringify(args)}`).not.toContain(secret);
    expect(seen, tool).not.toContain(team.id);
  }

  // A row that holds no link yet: rewriting one it already holds would change nothing.
  const unlinked = firstPage(await callTool(bob, "create_pages", { parent: { database_id: open }, pages: [{ title: "unlinked" }] }));

  // Calls aimed at the closed team: refused, and answered like an id that does not exist.
  const aimed: [string, (id: string) => Json, string][] = [
    ["fetch", (id) => ({ id }), hidden],
    ["fetch", (id) => ({ id }), child],
    ["fetch", (id) => ({ id }), gone],
    ["fetch", (id) => ({ id }), hiddenDb],
    ["fetch", (id) => ({ id }), hiddenRow],
    ["fetch", (id) => ({ id }), hiddenView],
    ["list_pages", (id) => ({ team_id: id }), team.id],
    ["list_pages", (id) => ({ parent_page_id: id }), hidden],
    ["query_database", (id) => ({ database_id: id }), hiddenDb],
    ["create_pages", (id) => ({ parent: { team_id: id }, pages: [{ title: "n" }] }), team.id],
    ["create_pages", (id) => ({ parent: { page_id: id }, pages: [{ title: "n" }] }), hidden],
    ["create_pages", (id) => ({ parent: { database_id: id }, pages: [{ title: "n" }] }), hiddenDb],
    ["create_database", (id) => ({ parent: { team_id: id }, title: "n", properties: [] }), team.id],
    ["create_database", (id) => ({ parent: { page_id: id }, title: "n", properties: [] }), hidden],
    ["update_page", (id) => ({ page_id: id, title: "pwned" }), hidden],
    ["move_pages", (id) => ({ page_ids: [id], new_parent: { team_id: general } }), hidden],
    ["move_pages", (id) => ({ page_ids: [own], new_parent: { team_id: id } }), team.id],
    ["move_pages", (id) => ({ page_ids: [own], new_parent: { page_id: id } }), hidden],
    ["archive_pages", (id) => ({ page_ids: [id] }), hidden],
    ["restore_pages", (id) => ({ page_ids: [id] }), gone],
    ["get_comments", (id) => ({ page_id: id }), hidden],
    ["create_comment", (id) => ({ page_id: id, body: "n" }), hidden],
    ["create_comment", (id) => ({ page_id: own, thread_id: id, body: "n" }), thread["thread_id"] as string],
    ["update_database_schema", (id) => ({ database_id: id, add: [{ name: "n", type: "text" }] }), hiddenDb],
    ["create_view", (id) => ({ database_id: id, name: "n", type: "table" }), hiddenDb],
    ["update_view", (id) => ({ view_id: id, name: "n" }), hiddenView],
    // Naming another workspace, the wrong kind of parent or unusable input must not answer before the read check.
    ["create_pages", (id) => ({ workspace_id: two.id, parent: { page_id: id }, pages: [{ title: "n" }] }), hidden],
    ["create_pages", (id) => ({ workspace_id: two.id, parent: { database_id: id }, pages: [{ title: "n" }] }), hiddenDb],
    ["create_database", (id) => ({ workspace_id: two.id, parent: { page_id: id }, title: "n", properties: [] }), hidden],
    ["create_database", (id) => ({ parent: { page_id: id }, title: "n", properties: [] }), hiddenDb],
    ["create_database", (id) => ({ parent: { page_id: id }, title: "n", properties: [] }), hiddenView],
    ["update_page", (id) => ({ page_id: id, properties: { Link: [] } }), hidden],
    ["create_pages", (id) => ({ parent: { database_id: open }, pages: [{ title: "n", properties: { Link: [id] } }] }), hiddenRow],
    ["update_page", (id) => ({ page_id: unlinked, properties: { Link: [id] } }), hiddenRow],
    ["create_database", (id) => ({ parent: { team_id: general }, title: "n", properties: [{ name: "L", type: "relation", relation: { target_database_id: id } }] }), hiddenDb],
    ["update_database_schema", (id) => ({ database_id: open, add: [{ name: "L2", type: "relation", relation: { target_database_id: id, two_way: true } }] }), hiddenDb],
  ];
  for (const probe of aimed) await expectLikeMissing(bob, probe, secret);
  // Nothing Bo attempted changed the closed team.
  expect((await callTool(alice, "fetch", { id: hidden }))["title"]).toBe(`Plan ${secret}`);
  expect((await callTool(alice, "fetch", { id: gone }))["in_trash"]).toBe(true);
  expect(idsOf(await callTool(alice, "list_pages", { workspace_id: one.id, team_id: team.id, limit: 100 }), "pages").sort()).toEqual([hidden, hiddenDb].sort());
  // The workspace B was not granted does not open either.
  expect(await attempt(bob, "fetch", { id: inTwo })).toMatch(/error/);

  const workspaces = [{ ...one, name: `One ${r}` }, { ...two, name: `Two ${r}` }] as Foreign["workspaces"];
  await expectHiddenAcrossWorkspaces(alice, { page, pageB, user: a, emailB, workspaces, own, secret });
  await commentThreadsCarry(alice, { page, user: a, workspace: one, teamId: general, r });
  await ctxB.close();
});
