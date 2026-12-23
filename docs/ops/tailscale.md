# Tailscale: HTTPS on the tailnet

Placeholders only (`<host>`, `<tailnet>`). Real hostnames are not committed.

## What it does

`tailscale serve` terminates HTTPS for the tailnet and forwards to the app on loopback. It gives the app an `https://<host>.<tailnet>.ts.net` origin, which Google OAuth, PWA install and Web Push need. Teammates must be on the tailnet to reach it.

## One-time setup (Tailscale admin console)

1. Enable MagicDNS.
2. Enable HTTPS certificates.
3. Invite teammates to the tailnet later, before the team starts using it.

## Commands

The helper is `scripts/tailscale-serve.ts`; `pnpm tailscale:serve` runs it. It reads `APP_PORT` (default `3000`, an integer 1–65535) and takes an optional HTTPS port: Tailscale Serve offers only `443` (default), `8443` and `10000`. Use `8443` or `10000` when `443` on this machine already serves something else; the address then carries the port, e.g. `https://<host>.<tailnet>.ts.net:8443`.

- `serve`: `pnpm tailscale:serve serve [8443]` → `tailscale serve --bg --https=<port> http://127.0.0.1:<APP_PORT>`.
- `status`: `tailscale serve status`.
- `off`: `pnpm tailscale:serve off [8443]` → `tailscale serve --https=<port> off`.

The script never runs `tailscale funnel`. Public exposure is a separate decision.

## After serving

1. Set `APP_URL` in `.env` to the served address (including `:8443` or `:10000` if used) and restart with `docker compose --profile app up -d`. The app accepts exactly one origin, so `localhost` no longer works for sign-in.
2. Add `$APP_URL/api/auth/callback/google` to the Google OAuth client's redirect URIs, and each teammate as a test user.
3. Teammates join the tailnet, install Tailscale and open `APP_URL`. Claude setup is in the app under Settings → Connections; the address it shows is `$APP_URL/mcp`.

## Trust chain

`tailscale serve` adds `X-Forwarded-For`. The app trusts only the Docker gateway (`TRUST_PROXY`, see `runbook.md`). Do not add the tailnet range to `TRUST_PROXY`.

## Checks

- `curl -fsS $APP_URL/healthz` from a tailnet device.
- `curl -s $APP_URL/.well-known/oauth-protected-resource/mcp` names `$APP_URL/mcp` as the resource.
- From a device not on the tailnet, the URL must not load.

## Test sign-in preview (TEST_AUTH_TAILNET)

By default the server refuses `TEST_AUTH` unless `HOST` and `APP_URL` are loopback. For a dev preview on your own tailnet you can set `TEST_AUTH_TAILNET=1`, which relaxes only that check and only when all of these hold: `NODE_ENV=development` (set explicitly), `TEST_AUTH=1`, `HOST` is a single IPv4 in 100.64.0.0/10, and `APP_URL` is http(s) with that same host or a `*.ts.net` name. The server still allows exactly one Origin (`APP_URL`). This is preview only, never on a team-shared deployment: anyone on the tailnet who can reach the port can sign in as any test user. The test outbox returns only the signed-in accounts' mail on a tailnet URL, and a caller can sign in as any `@test.local` address that has no pending invite, without a password. When `APP_URL` is not loopback, test sign-in refuses (403) an address with a pending invite, and the outbox withholds invite mail for such an address even from a session opened before the invite, so nobody can read another person's invite token this way; to accept such an invite, use Google sign-in or a loopback server. Loopback behaviour is unchanged. (The app has no magic-link sign-in.)

## A separate HTTPS name for Qotion (not yet implemented)

Nothing in this section has been built or tested. Check it against Tailscale's current docs before relying on it.

With plain `tailscale serve`, a machine has only its own `ts.net` name. Other services on the same machine must use another port (`https://<host>.<tailnet>.ts.net:8443`) or a path. Do not use a path for Qotion: it expects to be served at `/`.

### Preferred: a Tailscale sidecar

Run the official `tailscale/tailscale` image as a Compose service that joins the tailnet as its own device, which gives `https://<name>.<tailnet>.ts.net` on port 443.

| Needs | Notes |
|---|---|
| `TS_AUTHKEY` | In `.env` only, never committed. |
| `TS_HOSTNAME` | The `<name>` above. |
| `TS_STATE_DIR` | On a volume, so the device keeps its identity; otherwise every restart adds a new device. |
| `TS_SERVE_CONFIG` | JSON serve config. Mount its **directory**, not the single file. Take the format from `tailscale serve status --json`. |
| HTTPS certificates | Enabled for the tailnet (see above). |

Changes the app needs:

- **Network:** Tailscale documents only `http://127.0.0.1` as a serve proxy target, so do not assume `http://app:3000` works. Run the app in the sidecar's network namespace (`network_mode: service:<sidecar>`). The app service then drops its own `ports` and `networks`.
- **`HOST`:** set `127.0.0.1`, so the app is not also reachable over plain http on the sidecar's tailnet address. Compose currently pins `0.0.0.0`.
- **`DATABASE_URL`:** the sidecar must be on the `tn` network, so the app can still reach `db`.
- **`TRUST_PROXY`:** requests now come from the sidecar over loopback, so use `127.0.0.1` instead of the Docker gateway. Compose currently pins the gateway.
- **`APP_URL` and Google:** set `APP_URL=https://<name>.<tailnet>.ts.net` and add `$APP_URL/api/auth/callback/google` to the OAuth client.

Check after setup that each device appears with its own client IP in the app log (see `runbook.md`).

### Alternative: Tailscale Services (untried)

[Tailscale Services](https://tailscale.com/kb/1552/tailscale-services) gives named services on one host. It needs Tailscale 1.86 or later, a host with a tag-based identity, and an admin to create the service and approve the host.
