import type { z } from "zod";

/**
 * `device` = device cookies only (no account pin); `session` = cookies + `X-TN-Account`/`X-TN-User`;
 * `signedUpload` = a PUT of raw bytes: pinless like `device`, the handler checks the uploader's device
 * session and the signed token.
 */
export type RouteAuth = "public" | "device" | "session" | "session_or_token" | "signedUpload";
export const ROUTE_AUTHS: readonly RouteAuth[] = ["public", "device", "session", "session_or_token", "signedUpload"];
export const isRouteAuth = (value: unknown): value is RouteAuth => ROUTE_AUTHS.some((auth) => auth === value);

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** A raw (non-JSON) payload: documented as `format: binary`, never serialised by the schema. */
export interface BinaryDoc {
  contentType: string;
  description: string;
}

/**
 * 204 and 302 have no body, so no schema or example (302 documents a `Location` header); 200/201 carry both.
 * `binary` = a 200 that streams bytes; `redirectStatus: 302` adds the redirect some storage backends answer instead.
 */
export type RouteResponse<R extends z.ZodType> =
  | { status: 204 | 302; description: string }
  | { status: 200 | 201; schema: R; description: string; example: z.input<R> }
  | { status: 200; binary: BinaryDoc; redirectStatus?: 302 };
