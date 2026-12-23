import { type FetchOutput, PageCover } from "@tn/core/contracts";
import { AppError } from "../../errors.ts";
import type { PageLook } from "../ports.ts";

type LookInput = { icon?: string | null | undefined; cover?: { url: string } | null | undefined };

function toCover(cover: { url: string }): PageCover {
  const parsed = PageCover.safeParse({ v: 1, kind: "link", url: cover.url });
  if (!parsed.success) throw new AppError("VALIDATION_FAILED", "cover.url must be an https image URL");
  return parsed.data;
}

/** The agent's icon and cover as the page patch takes them; absent fields are left out. */
export function toPageLook(input: LookInput): PageLook {
  const { icon, cover } = input;
  return {
    ...(icon === undefined ? {} : { icon }),
    ...(cover === undefined ? {} : { cover: cover === null ? null : toCover(cover) }),
  };
}

export const hasLook = (look: PageLook): boolean => look.icon !== undefined || look.cover !== undefined;

/** `icon` and `cover` of a fetched page, when it has them. */
export function lookFields(page: { icon: string | null; cover: PageCover | null }): Pick<FetchOutput, "icon" | "cover"> {
  const cover = page.cover === null ? {} : { cover: page.cover.kind === "link" ? { kind: "link", url: page.cover.url } : { kind: page.cover.kind } };
  return { ...(page.icon === null ? {} : { icon: page.icon }), ...cover };
}
