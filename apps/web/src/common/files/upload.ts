import {
  ApiError as ApiErrorBody,
  CreateFileResponse,
  FileResponse,
  parseFileStatus,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { ApiError, api, requireOnline } from "../api/index.ts";
import { isServerReachable } from "../offline/connectivity.ts";
import { isOfflineError } from "../offline/errors.ts";
import { toastStore } from "../ui/index.ts";

const POLL_INTERVAL_MS = 500;
const POLL_LIMIT_MS = 30_000;
export const OFFLINE_MESSAGE = "You're offline — uploading needs a connection";

/** An offline upload failure whose reason is already in a toast; callers must not add another. */
export class UploadOfflineError extends Error {}

export interface UploadFileInput {
  workspaceId: WorkspaceId;
  pageId: string;
  file: File;
  account: number;
  userId: UserId;
}

/** Seams for tests: the PUT fetch and the poll delay. Production uses the global fetch and a timer. */
export interface UploadDeps {
  fetch?: typeof globalThis.fetch;
  wait?: (ms: number) => Promise<void>;
}

const timerWait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function putError(res: Response): Promise<ApiError> {
  const raw: unknown = await res.json().catch(() => null);
  const parsed = ApiErrorBody.safeParse(raw);
  if (parsed.success) {
    const { code, message, requestId, details } = parsed.data.error;
    return new ApiError(code, message, { status: res.status, requestId, details });
  }
  return new ApiError("HTTP_ERROR", res.statusText || `HTTP ${res.status}`, { status: res.status });
}

const isNavigatorOffline = (): boolean => typeof navigator !== "undefined" && navigator.onLine === false;

const isDisconnected = (): boolean => isNavigatorOffline() || !isServerReachable();

/** BlockNote replaces the thrown reason with its own "Upload failed", so the toast is what says why. */
function offlineFailure(): UploadOfflineError {
  // Several files from one paste or drop fail together: one toast says it for all of them.
  const shown = toastStore.getState().some((toast) => toast.message === OFFLINE_MESSAGE);
  if (!shown) toastStore.show({ message: OFFLINE_MESSAGE });
  return new UploadOfflineError(OFFLINE_MESSAGE);
}

function isConnectionError(error: unknown): boolean {
  if (isOfflineError(error)) return true;
  const status = error instanceof ApiError ? error.status : undefined;
  if (status === 0) return true;
  // A 4xx is the server's own answer (too large, forbidden): keep its reason.
  return isDisconnected() && !(status !== undefined && status >= 400 && status < 500);
}

/** The writes of an upload: reserve the file, PUT its bytes, mark it complete. */
async function sendFile(input: UploadFileInput, base: string, doFetch: typeof globalThis.fetch) {
  const { workspaceId, pageId, file, account, userId } = input;
  const { gateway } = api();
  const created = await requireOnline(
    gateway.mutate(
      {
        kind: "file.create",
        method: "POST",
        path: base,
        body: { pageId, name: file.name, mime: file.type || "application/octet-stream", size: file.size },
        account,
        userId,
        workspaceId,
      },
      CreateFileResponse,
    ),
  );

  // Exactly the headers the server returned: no app headers, no pin headers (the signed URL is the credential).
  const put = await doFetch(created.upload.url, {
    method: "PUT",
    headers: created.upload.headers,
    body: file,
    credentials: "same-origin",
  }).catch((error: unknown) => {
    // The raw PUT rejects with a bare TypeError when the connection drops.
    throw new ApiError("NETWORK", String(error), { status: 0 });
  });
  if (!put.ok) throw await putError(put);

  const filePath = `${base}/${created.file.id}`;
  const completed = (
    await requireOnline(
      gateway.mutate(
        { kind: "file.complete", method: "POST", path: `${filePath}/complete`, body: {}, account, userId, workspaceId },
        FileResponse,
      ),
    )
  ).file;
  return { filePath, completed };
}

/**
 * Create -> PUT bytes -> complete -> poll while the server processes (raster images get a clean copy).
 * Resolves to the stable file path stored in the image/file block (`/api/v1/files/<id>`).
 */
export async function uploadFile(input: UploadFileInput, deps: UploadDeps = {}): Promise<string> {
  const doFetch = deps.fetch ?? globalThis.fetch.bind(globalThis);
  const wait = deps.wait ?? timerWait;
  const { workspaceId, account } = input;
  const { client } = api();
  const base = `/api/v1/workspaces/${workspaceId}/files`;

  if (isDisconnected()) throw offlineFailure();
  const sent = await sendFile(input, base, doFetch).catch((error: unknown) => {
    throw isConnectionError(error) ? offlineFailure() : error;
  });
  const { filePath } = sent;
  let current = sent.completed;

  for (let waited = 0; parseFileStatus(current.status) === "processing"; waited += POLL_INTERVAL_MS) {
    if (waited >= POLL_LIMIT_MS) throw new ApiError("TIMEOUT", "File processing took too long", { status: 0 });
    await wait(POLL_INTERVAL_MS);
    current = (await client.get(filePath, FileResponse, { account })).file;
  }
  if (parseFileStatus(current.status) !== "ready") {
    throw new ApiError("FILE_PROCESSING_FAILED", `File ended as ${current.status}`, { status: 0 });
  }
  return `/api/v1/files/${current.id}`;
}
