# Notifications: push, email and the bell

Placeholders only (`<host>`, `<tailnet>`, `<RESEND_API_KEY>`, `<VERIFIED-DOMAIN>`). Real values live in `.env` (git-ignored), never in this file or in commits.

Notifications reach people three ways: the in-app bell (always on), Web Push to installed apps and browsers, and email. Mentions and comment replies are the immediate kinds; status changes and the daily digest are opt-in per user.

## Environment (`.env`)

Set these on the server, next to the other secrets in `runbook.md`.

| Key | Value | Notes |
|---|---|---|
| `PUSH` | `webpush` | `webpush` sends real pushes. `memory` is for tests only and is refused in production. `none` turns push off. |
| `VAPID_PUBLIC_KEY` | generated | Filled by `pnpm vapid:gen`. Public, but keep it with the other keys. |
| `VAPID_PRIVATE_KEY` | generated | Secret. Never log it or paste it anywhere. |
| `VAPID_SUBJECT` | `mailto:<ADMIN-ADDRESS>` or `https:<URL>` | Contact for the push services. Use a real mailbox you read. |
| `MAILER` | `smtp` | Optional when `SMTP_URL` is set (the default then is `smtp`). `memory` is refused in production. |
| `SMTP_URL` | see below | Must match `^smtps?://`. |
| `MAIL_FROM` | `Qotion <noreply@<VERIFIED-DOMAIN>>` | For Resend this must be an address on a verified domain. |

### Generating VAPID keys

```sh
pnpm vapid:gen
```

The command edits only the three `VAPID_*` lines of `.env`. Every other line stays byte-identical, and the file mode is kept at `0600`. It refuses to replace existing VAPID lines unless you pass `--force`. Use `--force` only when you mean to invalidate every existing push subscription. The command prints the public key only.

After the first run, restart the app container so it reads the new keys: `docker compose --profile app up -d`.

### Email: Mailpit (local) and Resend (real mail)

Mailpit catches all mail for local testing; nothing is delivered outside the machine. `compose.yaml` binds its SMTP port to `localhost:1025` and its UI to `localhost:8025` (loopback only). `.env.example` also lists `TN_MAILPIT_SMTP_PORT` and `TN_MAILPIT_UI_PORT`, but `compose.yaml` does not read them yet, so use the fixed ports.

```sh
SMTP_URL=smtp://localhost:1025
MAILER=smtp
MAIL_FROM=Qotion <noreply@<VERIFIED-DOMAIN>>
```

Open the Mailpit inbox at `http://localhost:8025`. Start it with `docker compose --profile dev up -d`.

Resend sends real email. Before switching to it:

1. Create a Resend API key and verify your sending domain (DNS records from Resend).
2. Use `MAIL_FROM` on that verified domain. Mail from an unverified sender is rejected.
3. Set the SMTP URL. The user name is the literal `resend`; the API key is the password.

Port `465` uses implicit TLS, so the scheme is `smtps://`:

```sh
SMTP_URL=smtps://resend:<RESEND_API_KEY>@smtp.resend.com:465
```

Port `587` uses STARTTLS, so the scheme is `smtp://`:

```sh
SMTP_URL=smtp://resend:<RESEND_API_KEY>@smtp.resend.com:587
```

Percent-encode any reserved character in the key. Never paste a real key into a shared chat, a ticket or a commit.

## Web Push on iPhone and iPad

iOS supports Web Push only for a web app installed to the Home Screen, and only from iOS 16.4 or later.

1. Open the `https://<host>.<tailnet>.ts.net` origin in Safari. Plain `http` and bare IP addresses do not work.
2. Share → **Add to Home Screen**, then open Qotion from the Home Screen icon. Push does not work from a Safari tab.
3. Open **Settings → Notifications** in the app and enable push. iOS asks for permission once.

Each account enables push separately, even on a device someone else already set up.

## Shared devices

A browser or Home Screen app can hold push subscriptions for more than one account. Each account enables push for itself. When someone signs out or disables push on a shared device, the subscription stays for the other accounts that still use it. Push titles name the workspace, so two accounts on one device can be told apart.

## Delivery limits

To keep a noisy page from flooding someone's phone or inbox:

- At most **20 immediate pushes per recipient per rolling hour**, and at most **20 immediate emails per recipient per rolling hour**.
- Within that total, at most **10 notifications from the same person** to the same recipient per hour.
- Over a limit, the item stays in the bell. If the digest is on, the digest still covers it.
- A limit hit is logged once per hour. Logs contain the endpoint host only, never the subscription keys.

## Troubleshooting

- **No push after enabling it:** check `PUSH=webpush` and that `VAPID_*` are set. Restart the app container after `pnpm vapid:gen`.
- **Push works on desktop but not iPhone:** confirm the Home Screen app is open (not the Safari tab), iOS is 16.4 or later, and the origin is the `https://` tailnet name.
- **Email missing with Resend:** check the `MAIL_FROM` domain is verified and the API key is current. The app logs refusals without the key.
- **Expired push endpoints:** the server deletes subscriptions that the push service reports as gone (404 or 410), and those whose session has been revoked. A user who sees no push after a long gap should enable push again.
