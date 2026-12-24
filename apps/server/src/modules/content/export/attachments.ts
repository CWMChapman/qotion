import type { FileId } from "@tn/core/contracts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { AppError } from "../../../errors.ts";
import type { FilesService } from "../../files/index.ts";
import { createNamer, splitExtension } from "./paths.ts";

export type Attachment = { fileId: FileId; name: string; path: string; size: number };

const FOLDER = "files/";

/** The uploaded files an export's pages use, each looked up once and given one path. */
export function createAttachments(files: Pick<FilesService, "getMeta">, ctx: ServiceCtx) {
  const nameIn = createNamer();
  const found = new Map<string, Attachment | null>();

  async function lookUp(fileId: FileId): Promise<Attachment | null> {
    try {
      const { file } = await files.getMeta(ctx, { fileId });
      if (file.status !== "ready") return null;
      const { base, ext } = splitExtension(file.name);
      // The namer numbers whole names, so the extension is added to a name that is unique without it.
      return { fileId, name: file.name, path: `${nameIn(FOLDER, base)}${ext}`, size: file.size };
    } catch (err) {
      // Deleted, or on a page this person cannot open: the export says so instead of failing.
      if (err instanceof AppError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) return null;
      throw err;
    }
  }

  return {
    async add(ids: Iterable<FileId>): Promise<void> {
      for (const id of ids) if (!found.has(id)) found.set(id, await lookUp(id));
    },
    get: (fileId: string): Attachment | null => found.get(fileId) ?? null,
    all: (): Attachment[] => [...found.values()].flatMap((file) => file ?? []),
    missing: (): number => [...found.values()].filter((file) => file === null).length,
  };
}

export type Attachments = ReturnType<typeof createAttachments>;
