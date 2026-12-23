# MCP: connecting clients

Placeholders only. `$APP_URL` is your app's public origin (for example `https://<app-host>`, set it in your shell; it is never committed). `$TN_API_TOKEN` is a personal API token you create in Settings.

The MCP endpoint is `$APP_URL/mcp` (Streamable HTTP). Clients discover it, register, and ask you to sign in and pick workspaces (OAuth 2.1 with PKCE).

## Before you start

- You need a signed-in account on the app and at least one workspace you are a member of.
- Local clients (Claude Code, Claude Desktop, Cursor, local agents) must be able to reach `$APP_URL`. In v1 that means being on the tailnet, or on the same computer for a local release build (`http://localhost:<port>`).
- For non-engineers: **Settings → Connections** in the app has step-by-step setup for Claude Code and Claude Desktop, with the commands for this server ready to copy.
- Sign-in opens in your browser. Consent lists your workspaces; you tick the ones the client may use.

## Claude Code

```sh
claude mcp add --scope user --transport http qotion $APP_URL/mcp
```

`--scope user` makes the server available in every folder. In Claude Code, run `/mcp`, choose `qotion` and then Authenticate: a browser opens for the OAuth flow.

## Cursor

In `~/.cursor/mcp.json` (or the project's `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "qotion": {
      "url": "$APP_URL/mcp"
    }
  }
}
```

Cursor starts the OAuth flow the first time the server is used.

## Claude Desktop

The config-file route is the primary one. It needs Node.js, and the desktop extension pins the same bridge.

1. Install Node.js LTS from <https://nodejs.org/en/download> if you don't have it.
2. In Claude Desktop, open **Settings → Developer → Edit Config**. This opens `claude_desktop_config.json`.
3. Add Qotion under `mcpServers`. If the file already has a `mcpServers` block, add Qotion inside it — do not replace the other entries.

Mac:

```json
{
  "mcpServers": {
    "qotion": {
      "command": "npx",
      "args": ["-y", "mcp-remote@0.17.4", "$APP_URL/mcp"]
    }
  }
}
```

Windows (`cmd /c npx`):

```json
{
  "mcpServers": {
    "qotion": {
      "command": "cmd",
      "args": ["/c", "npx", "-y", "mcp-remote@0.17.4", "$APP_URL/mcp"]
    }
  }
}
```

For an `http:` address that is not loopback (`http://localhost:<port>`, `http://127.0.0.1:<port>`), append `"--allow-http"` after the URL.

4. Quit Claude Desktop completely, then reopen it.
5. The first tool call opens your browser: sign in, tick the workspaces Claude may use, and click Allow.

The desktop extension (`$APP_URL/downloads/qotion.mcpb`, also offered in Settings → Connections → Claude Desktop) is the secondary option: it bundles the same pinned `mcp-remote`, so nothing else is needed, but it may not install on some Claude Desktop versions. If it does not, use the steps above. `apps/desktop-extension` holds the bundle; `pnpm --filter @tn/desktop-extension bundle` rebuilds it alone. The consent screen names the client "Claude Desktop".

Use **Settings → Connectors → Add custom connector** only when `$APP_URL` is public HTTPS on port 443: custom connectors connect from Anthropic's servers, which cannot reach a tailnet or localhost address (see Reachability).

## Stdio-only clients: `mcp-remote`

Any client that only speaks stdio can reach the endpoint through the generic `mcp-remote` bridge:

```sh
npx -y mcp-remote $APP_URL/mcp
```

The bridge runs the same OAuth flow as the clients above. The Claude Desktop extension is this bridge, bundled.

## One registration per account

Each account is its own MCP registration with its own OAuth token. To use two accounts (for example a work Google identity and a personal one), register the server twice under different names:

```sh
claude mcp add --scope user --transport http qotion-work $APP_URL/mcp
claude mcp add --scope user --transport http qotion-personal $APP_URL/mcp
```

Sign in with a different Google identity for each registration. Within one account, tools take a `workspace_id`; `list_workspaces` shows which workspaces the token can see.

## Headless agents: API token

Scripts, cron jobs and local agents that cannot open a browser use a personal API token instead of OAuth.

1. In the app, open Settings, then API tokens, and create a token for one workspace. Choose `read` or `read_write`, and an optional expiry.
2. Copy the token when it is shown. It is displayed once and stored only as a hash. Keep it in a secret store or an environment variable, not in a committed file.
3. Send it as a Bearer header on every request:

```sh
curl -H "Authorization: Bearer $TN_API_TOKEN" $APP_URL/mcp
```

For clients that take headers in their config, add the same header (Cursor example):

```json
{
  "mcpServers": {
    "notes-agent": {
      "url": "$APP_URL/mcp",
      "headers": {
        "Authorization": "Bearer $TN_API_TOKEN"
      }
    }
  }
}
```

A token is bound to one workspace and one user. A `read` token gets `FORBIDDEN` on write tools. Each token is limited to 20 active tokens per user per workspace.

## Revoking access

- **A client connection:** open Settings, then Connections. Find the entry (it shows the client name, workspace and grant date) and choose Revoke. The client's next tool call fails with `FORBIDDEN`, and its token refresh fails with `invalid_grant`.
- **An API token:** open Settings, then API tokens, and revoke it. It stops working immediately.
- **Removing a member:** if you are removed from a workspace, that workspace's grants and tokens stop working. Re-adding the member does not revive them; the connection must be re-consented or the token recreated.

Signing out of the app does not disconnect agents. Their tokens stay valid until revoked in Settings. Access tokens issued through OAuth can live up to 15 minutes after revocation; the per-call grant check closes that gap.

## Reachability (v1)

v1 serves `/mcp` to clients on the tailnet only. Claude.ai web and phone connectors connect from Anthropic's servers and cannot reach a tailnet-only address. Making them work needs a public endpoint (Tailscale Funnel), which is planned for v2 and will expose only the MCP, OAuth metadata and token endpoints.
