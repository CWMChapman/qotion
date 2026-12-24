import type { UserId } from "@tn/core/contracts";
import { api, ApiError } from "../api/index.ts";
import { isOfflineError } from "../offline/errors.ts";
import { showProgressToast, toastStore } from "../ui/index.ts";

/** Long enough for the browser to have read the file; Safari reads it after the click returns. */
const RELEASE_MS = 60_000;

function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), RELEASE_MS);
}

function failureText(err: unknown): string {
  if (isOfflineError(err) || (err instanceof ApiError && err.code === "NETWORK")) return "Couldn't finish the export. Check your connection and try again.";
  if (err instanceof ApiError && err.code === "PAYLOAD_TOO_LARGE") return "This is too large for one export. Export its pages one at a time.";
  if (err instanceof ApiError && err.code === "RATE_LIMITED") return "Too many exports. Wait a minute and try again.";
  return "Couldn't export";
}

/** Downloads an export and saves it as `<name>.zip`, with a toast while it is prepared. True when it was saved. */
export async function downloadArchive(req: { path: string; account: number; userId: UserId; name: string }): Promise<boolean> {
  const endProgress = showProgressToast("Preparing export…");
  try {
    const blob = await api().client.download(req.path, { account: req.account, userId: req.userId });
    // Browsers replace the characters a file system refuses; only an empty name needs help.
    saveBlob(blob, `${req.name.trim() === "" ? "Untitled" : req.name.trim()}.zip`);
    endProgress();
    toastStore.show({ message: "Export downloaded" });
    return true;
  } catch (err) {
    endProgress();
    toastStore.show({ message: failureText(err) });
    return false;
  }
}
