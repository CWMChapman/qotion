import type { FastifyInstance } from "fastify";

export interface TestServer {
  /** `http://127.0.0.1:<port>`, no trailing slash. */
  url: string;
  /** `ws://127.0.0.1:<port>`. */
  wsUrl: string;
  /** The value browsers send as `Origin` for this server. */
  origin: string;
  close: () => Promise<void>;
}

/**
 * Listens on `127.0.0.1:0` (never the slot PORT) so real-socket tests cannot collide, and makes the bound
 * address the app's allowed origin: `securityPlugin`'s Origin rule and `assertUpgradeOrigin` both read it.
 * `close()` closes the app. Call it after `buildTestApp` (which already `ready()`s the app).
 */
export async function startTestServer(app: FastifyInstance): Promise<TestServer> {
  await app.listen({ host: "127.0.0.1", port: 0 });
  const address = app.server.address();
  if (address === null || typeof address === "string") throw new Error("test server is not listening on a TCP port");
  const origin = `http://127.0.0.1:${address.port}`;
  if (app.hasDecorator("tnAppOrigin")) app.tnAppOrigin = origin;
  return { url: origin, wsUrl: `ws://127.0.0.1:${address.port}`, origin, close: () => app.close() };
}
