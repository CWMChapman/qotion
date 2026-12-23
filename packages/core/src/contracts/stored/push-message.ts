import { z } from "zod";
import { NotificationId } from "../ids.ts";

const PATH_MAX = 2_048;
const FIRST_PRINTABLE = 0x20;
const DEL = 0x7f;

/**
 * Same-origin relative path, as a pure string rule (core has no `URL` global): exactly one leading
 * `/`, the second character not `/` or `\`, no `\` and no control character anywhere, at most 2,048 characters.
 * The service worker and the server renderer additionally check `new URL(path, origin).origin` locally.
 */
export function isSameOriginPath(path: string): boolean {
  if (path.length === 0 || path.length > PATH_MAX || path[0] !== "/") return false;
  if (path[1] === "/" || path[1] === "\\") return false;
  for (let i = 0; i < path.length; i++) {
    const code = path.charCodeAt(i);
    if (code < FIRST_PRINTABLE || code === DEL || path[i] === "\\") return false;
  }
  return true;
}

export const PushMessage = z
  .object({
    v: z.literal(1),
    title: z.string().max(120),
    body: z.string().max(240),
    url: z.string().refine(isSameOriginPath, { message: "url must be a same-origin relative path" }),
    tag: z.string().min(1).max(128),
    notificationId: NotificationId,
  })
  .meta({
    id: "PushMessage",
    description: "Web Push payload v1; `title` names the workspace, `url` is the device-independent deep link /n/<id>?u=<userId>",
    examples: [
      {
        v: 1,
        title: "Acme: Ada mentioned you",
        body: "Can you take a look at this?",
        url: "/n/01950000-0000-7000-8000-000000000c01?u=01950000-0000-7000-8000-000000000001",
        tag: "01950000-0000-7000-8000-000000000c01",
        notificationId: "01950000-0000-7000-8000-000000000c01",
      },
    ],
  });
export type PushMessage = z.infer<typeof PushMessage>;

/** Validates a push message; throws when it does not parse. */
export const parsePushMessage = (raw: unknown): PushMessage => PushMessage.parse(raw);
