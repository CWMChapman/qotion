# Sign in with your own login server (OpenID Connect)

Works with any OpenID Connect provider, such as Pocket ID, Authelia, Authentik or Keycloak. Use it instead of Google sign-in or beside it.

## 1. Create a client at your provider

- Type: confidential (it has a secret), authorization code flow. PKCE (S256) may be required; Qotion always sends it.
- Redirect URI: `<APP_URL>/api/auth/callback/oidc`, for example `https://<host>.<tailnet>.ts.net/api/auth/callback/oidc`.
- Scopes: `openid`, `email`, `profile`.
- ID tokens must be signed with a published key (RS256, ES256 or EdDSA), not with the client secret (HS256).

## 2. Set it in `.env`

```sh
OIDC_ISSUER=https://id.example.com   # the address whose /.well-known/openid-configuration opens
OIDC_CLIENT_ID=<from your provider>
OIDC_CLIENT_SECRET=<from your provider>
OIDC_NAME=Pocket ID                  # the button reads "Continue with Pocket ID"
```

The first three go together. In production the issuer must be https, and the Qotion **container** must be able to reach it: `localhost` there is the container itself.

Restart with `docker compose up -d`. To drop Google sign-in, leave both `GOOGLE_` keys empty.

## Who can sign in

- Anyone your provider lets through, within `SIGNUP_MODE` (see `runbook.md`). Restrict the client at the provider, or set `SIGNUP_MODE`.
- The provider must report `email_verified: true` for a new person. Some report false until you verify the address or change a setting.
- A person is known by the provider's id for them, not by email. Someone who already has an account through Google keeps using Google: the same email here is refused, so that no provider can open accounts made with another.

## If something goes wrong

`docker compose logs app` has a `sign-in refused` line with a `reason`:

- `account_not_linked`: that email already has an account made with the other sign-in.
- `SIGNUP_CLOSED`: the email is not verified, or `SIGNUP_MODE` does not allow it.
- No button on the sign-in page: the three `OIDC_` keys are not all set for the app container.
- An error on pressing the button: the container cannot open the issuer's `/.well-known/openid-configuration`.
