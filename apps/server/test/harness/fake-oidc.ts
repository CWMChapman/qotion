import { createHash, createSign, generateKeyPairSync, randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

export type OidcPerson = { sub: string; email?: string; email_verified?: boolean; name?: string; preferred_username?: string };

type Pending = { person: OidcPerson; nonce: string | null; challenge: string | null; redirectUri: string };

const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url");

/** A small OpenID Connect provider on loopback: discovery, keys, codes with PKCE, and RS256 ID tokens. */
export async function startFakeOidc(client: { id: string; secret: string }) {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  const codes = new Map<string, Pending>();
  const tweaks = { forgedSignature: false, audience: null as string | null, nonce: null as string | null };
  let issuer = "";

  function idToken({ person, nonce }: Pending): string {
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: issuer, aud: tweaks.audience ?? client.id, iat: now, exp: now + 300, ...(nonce === null ? {} : { nonce: tweaks.nonce ?? nonce }), ...person };
    const input = `${b64({ alg: "RS256", kid: "k1", typ: "JWT" })}.${b64(claims)}`;
    return `${input}.${createSign("RSA-SHA256").update(input).sign(tweaks.forgedSignature ? stranger : privateKey, "base64url")}`;
  }

  function redeem(form: URLSearchParams, authorization: string | undefined): object | null {
    const basic = `Basic ${Buffer.from(`${client.id}:${client.secret}`).toString("base64")}`;
    if (form.get("client_secret") !== client.secret && authorization !== basic) return null;
    const code = form.get("code") ?? "";
    const pending = codes.get(code);
    codes.delete(code);
    const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
    if (pending === undefined || pending.challenge !== challenge || pending.redirectUri !== form.get("redirect_uri")) return null;
    return { access_token: randomUUID(), token_type: "Bearer", expires_in: 300, id_token: idToken(pending) };
  }

  const server = http.createServer((req, res) => {
    const send = (status: number, body: unknown): void => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      if (req.url === "/.well-known/openid-configuration") {
        return send(200, { issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`, id_token_signing_alg_values_supported: ["RS256"] });
      }
      if (req.url === "/jwks") return send(200, { keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" }] });
      if (req.url === "/token") {
        const answer = redeem(new URLSearchParams(Buffer.concat(chunks).toString("utf8")), req.headers.authorization);
        return answer === null ? send(400, { error: "invalid_grant" }) : send(200, answer);
      }
      return send(404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const { port } = server.address() as AddressInfo;
  const close = () => new Promise<void>((resolve) => (server.closeAllConnections(), server.close(() => resolve())));

  return {
    issuer,
    /** Stops answering, on the same address `resume` brings it back to. */
    pause: close,
    resume: () => new Promise<void>((resolve) => void server.listen(port, "127.0.0.1", () => resolve())),
    tweaks,
    /** `person` signs in and agrees at `authorizationUrl`; returns where their browser is sent back to. */
    approve(authorizationUrl: string, person: OidcPerson): string {
      const url = new URL(authorizationUrl);
      const code = randomUUID();
      const redirectUri = url.searchParams.get("redirect_uri") ?? "";
      codes.set(code, { person, nonce: url.searchParams.get("nonce"), challenge: url.searchParams.get("code_challenge"), redirectUri });
      const back = new URL(redirectUri);
      back.searchParams.set("code", code);
      back.searchParams.set("state", url.searchParams.get("state") ?? "");
      return back.pathname + back.search;
    },
    close,
  };
}
