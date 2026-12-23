import type { Auth } from "./port.ts";

export interface JarTarget {
  auth: Auth;
  appUrl: string;
}

/** Minimal cookie jar for in-process tests: keeps name=value pairs, drops expired ones. */
export interface Jar {
  readonly cookies: Map<string, string>;
  header(): string;
  absorb(res: Response): void;
  clone(): Jar;
  /** POST JSON to `auth.handle` with this jar's cookies and the app Origin. */
  post(target: JarTarget, path: string, body: unknown): Promise<Response>;
}

export function createJar(initial?: Map<string, string>): Jar {
  const cookies = new Map(initial);
  const jar: Jar = {
    cookies,
    header: () => [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
    absorb(res) {
      for (const line of res.headers.getSetCookie()) {
        const [pair = "", ...attrs] = line.split(";");
        const eq = pair.indexOf("=");
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        const maxAge = attrs.map((a) => a.trim().toLowerCase()).find((a) => a.startsWith("max-age="));
        if (value === "" || maxAge === "max-age=0") cookies.delete(name);
        else cookies.set(name, value);
      }
    },
    clone: () => createJar(cookies),
    async post({ auth, appUrl }, path, body) {
      const headers = new Headers({ "content-type": "application/json", origin: appUrl });
      if (cookies.size > 0) headers.set("cookie", jar.header());
      const res = await auth.handle(new Request(new URL(path, appUrl), { method: "POST", headers, body: JSON.stringify(body) }));
      jar.absorb(res);
      return res;
    },
  };
  return jar;
}

export function jarHeaders(jar: Jar): Headers {
  return new Headers({ cookie: jar.header() });
}
