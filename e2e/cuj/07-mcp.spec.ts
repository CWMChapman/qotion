import { expect, test } from "@playwright/test";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { uniqueEmail } from "../helpers/ids.ts";
import {
  CLIENT_NAME,
  MemoryOAuthProvider,
  bearerTransport,
  callTool,
  captureAuthCode,
  newClient,
  oauthTransport,
  parseCreatedDatabase,
  parsePageRefs,
  parseRowTitles,
  parseWorkspaces,
} from "../helpers/mcp.ts";

const DB_TITLE = "CUJ-7 tasks";
const ROW_TITLE = "CUJ-7 row";

test.describe("CUJ-7 MCP connect, write, attribution", () => {
  test("signed-out OAuth connect, database and row write, activity via the client, API-token read", async ({ page }) => {
    const email = uniqueEmail("cuj07");
    const provider = new MemoryOAuthProvider();

    // 1. Signed-out SDK client: the first POST /mcp is 401, the SDK runs DCR + PKCE and asks for authorization.
    const firstTransport = oauthTransport(provider);
    const firstClient = newClient();
    const failure = await firstClient.connect(firstTransport).then(
      () => null,
      (err: unknown) => err,
    );
    expect(failure).toBeInstanceOf(UnauthorizedError);
    const authorizeUrl = provider.authorizationUrl;
    if (authorizeUrl === null) throw new Error("the SDK did not request authorization");

    // 2. Browser (no cookies yet) opens the authorize URL: it bounces to sign-in with the signed query.
    const callback = await captureAuthCode(page);
    await page.goto(authorizeUrl.href);
    await expect(page).toHaveURL(/\/sign-in\?/);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Name").fill("CUJ7 Tester");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();

    // 3. SPA resumes the authorize request; consent names the client and the loopback redirect host.
    await expect(page).toHaveURL(/\/oauth\/consent\?/);
    await expect(page.getByText(`${CLIENT_NAME} wants`)).toBeVisible();
    await expect(page.getByText(/Redirects to 127\.0\.0\.1/)).toBeVisible();
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Allow", exact: true }).click();

    // 4. The code goes to the SDK, which exchanges it; a fresh client then calls the tools.
    await firstTransport.finishAuth(await callback.code);
    const client = newClient();
    await client.connect(oauthTransport(provider));

    const [ws] = parseWorkspaces(await callTool(client, "list_workspaces", {}));
    expect(ws).toBeDefined();
    if (ws === undefined) throw new Error("no workspace granted");

    const db = parseCreatedDatabase(
      await callTool(client, "create_database", {
        parent: { team_id: ws.teamId },
        title: DB_TITLE,
        properties: [{ name: "Status", type: "select", options: [{ name: "Done" }] }],
      }),
    );
    const [row] = parsePageRefs(
      await callTool(client, "create_pages", {
        parent: { database_id: db.id },
        pages: [{ title: ROW_TITLE, properties: { Status: "Done" } }],
      }),
    );
    expect(row).toBeDefined();
    if (row === undefined) throw new Error("create_pages returned no row");

    // 5. The browser opens the row: the activity panel attributes the write to the OAuth client.
    await page.goto(row.url);
    await page.getByRole("button", { name: "Page actions" }).click();
    await page.getByText("Activity", { exact: true }).click();
    await expect(page.getByText(`via ${CLIENT_NAME}`)).toBeVisible();
    await page.keyboard.press("Escape");

    // 6. API-token path: Settings creates a read-write token shown once; a bearer client reads the row.
    const workspacePath = row.url.slice(0, row.url.indexOf("/p/"));
    await page.goto(`${workspacePath}/settings/api-tokens`);
    // The dialog title changes from "Create API token" to "Token created" after submit; only one dialog is open.
    const dialog = page.getByRole("dialog");
    await page.getByRole("button", { name: "New token" }).click();
    await dialog.getByLabel("Name").fill("cuj7-api");
    await dialog.getByLabel("Access").selectOption("read_write");
    await dialog.getByRole("button", { name: "Create token" }).click();
    const token = await dialog.locator(".token-dialog__secret").textContent();
    expect(token).toMatch(/^tn_pat_/);
    if (token === null) throw new Error("the token dialog showed no secret");
    await dialog.getByRole("button", { name: "Done" }).click();

    const api = newClient();
    await api.connect(bearerTransport(token));
    const titles = parseRowTitles(await callTool(api, "query_database", { database_id: db.id }));
    expect(titles).toContain(ROW_TITLE);
  });
});
