import { OFFLINE_NOT_CACHED, OFFLINE_UNSUPPORTED } from "../../../../common/offline/errors.ts";
import { IconClose } from "../../../../common/ui/index.ts";
import type { Notice } from "../../events.ts";
import { databaseActions, databaseSelectors } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import "./DbNotices.css";

/** Plain words per error code (the server sends no finer reason); anything else is "Something went wrong". */
const UNREACHABLE = "Could not reach the server. Try again.";
const ERROR_TEXT: Record<string, string> = {
  VALIDATION_FAILED: "That value was not accepted",
  HTTP_ERROR: UNREACHABLE,
  NETWORK: UNREACHABLE,
  [OFFLINE_NOT_CACHED]: UNREACHABLE,
  [OFFLINE_UNSUPPORTED]: UNREACHABLE,
};

function noticeText({ kind, message, code }: Notice): string {
  if (kind === "info") return message;
  return ERROR_TEXT[code ?? ""] ?? "Something went wrong";
}

/** Store notices (saved-with-conflict info, failed saves) above a database. Equal ones in a row share a banner. */
export function DbNotices() {
  const notices = useDatabase(databaseSelectors.notices);
  if (notices.length === 0) return null;
  const groups: { text: string; kind: Notice["kind"]; ids: string[] }[] = [];
  for (const n of notices) {
    const text = noticeText(n);
    const last = groups.at(-1);
    if (last?.text === text && last.kind === n.kind) last.ids.push(n.id);
    else groups.push({ text, kind: n.kind, ids: [n.id] });
  }
  return (
    <div className="db-notices page-pad" role="status">
      {groups.map((g) => (
        <div key={g.ids[0]} className={`db-notice ${g.kind}`}>
          <span>{g.ids.length > 1 ? `${g.text} \u00d7${g.ids.length}` : g.text}</span>
          <button className="icon-btn tiny" aria-label="Dismiss notice" onClick={() => g.ids.forEach((id) => databaseActions.dismissNotice(id))}>
            <IconClose size={10} />
          </button>
        </div>
      ))}
    </div>
  );
}
