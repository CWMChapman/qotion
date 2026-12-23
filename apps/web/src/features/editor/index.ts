// features/editor public API: the only import surface for other features (SKILL §2 feature-via-index).
// BlockNote and Mantine are imported only inside this feature (team-notes-coding §4).
import { lazy } from "react";

export const Editor = lazy(() => import("./EditorImpl.tsx").then((m) => ({ default: m.EditorImpl })));

export const CollabEditor = lazy(() => import("./CollabEditor.tsx").then((m) => ({ default: m.CollabEditor })));
export type { CollabEditorProps } from "./CollabEditor.tsx";
export type { MoveBlocksHandler, MoveOrigin } from "./moveBlocks.ts";

/** The image-block upload path, reused for page covers. */
export { uploadFile, UploadOfflineError, type UploadFileInput } from "../../common/files/upload.ts";
