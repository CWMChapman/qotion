import { z } from "zod";
import { FileId } from "../ids.ts";
import { SafeUrl } from "./url.ts";

export const PAGE_COVER_GALLERY_ID_MAX = 40;

/** Vertical focus of an image cover, in percent; absent means centred. */
const PositionY = z.number().min(0).max(100).optional();
const HttpsUrl = SafeUrl.refine((url) => url.toLowerCase().startsWith("https://"), { message: "URL scheme must be https:" });

const FILE_ID = "01950000-0000-7000-8000-000000000090";

/** `pages.cover` (stored JSONB, v1): a built-in gallery cover, an uploaded image or an https link. */
export const PageCover = z
  .discriminatedUnion("kind", [
    z.object({ v: z.literal(1), kind: z.literal("gallery"), id: z.string().min(1).max(PAGE_COVER_GALLERY_ID_MAX) }),
    z.object({ v: z.literal(1), kind: z.literal("file"), fileId: FileId, positionY: PositionY }),
    z.object({ v: z.literal(1), kind: z.literal("link"), url: HttpsUrl, positionY: PositionY }),
  ])
  .meta({
    id: "PageCover",
    description: "A page cover: a gallery colour or gradient, an uploaded image file or an https image link",
    examples: [{ v: 1, kind: "file", fileId: FILE_ID, positionY: 50 }],
  });
export type PageCover = z.infer<typeof PageCover>;

/** Output form (responses and events): a kind this build does not know reads as no cover. */
export const PageCoverRead = PageCover.nullable().catch(null);

/** Tolerant reader of a stored cover: absent, unknown or unreadable is null. */
export function parsePageCover(raw: unknown): PageCover | null {
  const parsed = PageCover.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
