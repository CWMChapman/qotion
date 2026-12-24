import { useState, type ReactElement } from "react";
import { downloadArchive } from "../../../common/download/archive.ts";
import { SettingRow } from "../SettingRow.tsx";
import type { WorkspaceContext } from "./api.ts";

/** Everything the signed-in person can read in their teamspaces and private pages, as one ZIP. */
export function ExportRow({ ctx, name, online }: { ctx: WorkspaceContext; name: string; online: boolean }): ReactElement {
  const [busy, setBusy] = useState(false);
  async function run(): Promise<void> {
    setBusy(true);
    await downloadArchive({ path: `/api/v1/workspaces/${ctx.workspaceId}/export`, account: ctx.account, userId: ctx.userId, name });
    setBusy(false);
  }
  return (
    <SettingRow label="Export" description="Download your teamspaces and private pages as Markdown, CSV and attached files. Comments and history are not included.">
      <button type="button" className="settings-btn" disabled={busy || !online} aria-busy={busy} onClick={() => void run()}>
        {busy ? "Exporting…" : "Export"}
      </button>
    </SettingRow>
  );
}
