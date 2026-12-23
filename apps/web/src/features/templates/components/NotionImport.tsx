import { useId, useState, type ReactElement } from "react";
import type { TeamId, WorkspaceId } from "@tn/core/contracts";
import { CopyBlock } from "../../../common/clipboard/CopyBlock.tsx";
import { notionImportPrompt, readNotionLink, type NotionLink } from "../notionPrompt.ts";
import { TeamSelect, type TemplateTeam } from "./TeamSelect.tsx";
import "./NotionImport.css";

const NOTION_CONNECT = "https://developers.notion.com/guides/mcp/get-started-with-mcp";
const NOTION_DUPLICATE = "https://www.notion.com/help/duplicate-public-pages";

export interface NotionImportProps {
  workspace: { id: WorkspaceId; name: string };
  teams: readonly TemplateTeam[];
  teamId: TeamId | null;
  onPickTeam: (id: TeamId) => void;
  /** Settings → Connections of this workspace. */
  connectPath: string;
  /** False where the server offers no connector, on an address that is not secure. */
  available: boolean;
}

const HINTS: Record<NotionLink["kind"], string | null> = {
  empty: null,
  page: null,
  site: "This is a public page. Open it, choose Duplicate, then paste the link of your own copy.",
  invalid: "This isn't a link to a page in your Notion. Open the page there, choose Share, then Copy link. For a template, duplicate it first.",
};

/** A link out of the guide opens in a new tab, so what the user has filled in stays. */
function Out({ href, children }: { href: string; children: string }): ReactElement {
  return <a className="notion-import__link" href={href} target="_blank" rel="noreferrer">{children}</a>;
}

function LinkStep({ onLink }: { onLink: (link: NotionLink) => void }): ReactElement {
  const [text, setText] = useState("");
  const id = useId();
  const hint = HINTS[readNotionLink(text).kind];
  const change = (value: string): void => {
    setText(value);
    onLink(readNotionLink(value));
  };
  return (
    <li>
      <label className="notion-import__step" htmlFor={id}>Paste the link to your Notion page</label>
      <p>For a template from Notion's gallery, <Out href={NOTION_DUPLICATE}>duplicate it</Out> into your Notion first.</p>
      <input
        id={id}
        className="notion-import__input"
        type="url"
        inputMode="url"
        autoComplete="off"
        placeholder="https://www.notion.so/…"
        value={text}
        aria-invalid={hint !== null}
        aria-describedby={`${id}-hint`}
        onChange={(e) => change(e.target.value)}
      />
      <p id={`${id}-hint`} className="notion-import__hint" role="status">{hint}</p>
    </li>
  );
}

/**
 * Import from Notion: the user's own AI app copies the page with both connectors. Qotion never signs in to Notion, as
 * that would need a Notion app for every self-hosted server. Not the server's `modules/importer`, which an admin runs
 * on an export of a whole Notion workspace.
 */
export function NotionImport({ workspace, teams, teamId, onPickTeam, connectPath, available }: NotionImportProps): ReactElement {
  const [link, setLink] = useState<NotionLink>({ kind: "empty" });
  const team = teams.find(({ id }) => id === teamId);
  if (!available) return <p className="notion-import">Importing needs a secure address. Open Qotion over HTTPS to connect an AI app.</p>;
  return (
    <div className="notion-import">
      <p className="notion-import__intro">
        Your AI app, such as Claude, copies the page for you: text, databases, rows and views. Your Notion page stays as it is.
      </p>
      <ol className="notion-import__steps">
        <li>
          <p className="notion-import__step">Connect Qotion to your AI app</p>
          <p>Follow the steps in <Out href={connectPath}>Settings → Connections</Out>. Skip this if you have done it before.</p>
        </li>
        <li>
          <p className="notion-import__step">Connect Notion to the same app</p>
          <p>See <Out href={NOTION_CONNECT}>Notion's guide</Out>. Sign in to the workspace that has your page.</p>
        </li>
        <LinkStep onLink={setLink} />
        <li>
          <p className="notion-import__step">Copy this message into a new chat</p>
          <TeamSelect teams={teams} teamId={teamId} onPick={onPickTeam} />
          {link.kind === "page" && team !== undefined
            ? <CopyBlock label="Message for your AI app" text={notionImportPrompt(link.url, { origin: location.origin, workspace, team })} />
            : <p className="notion-import__waiting">The message appears here once you paste a link.</p>}
        </li>
      </ol>
      <p className="notion-import__note">
        Large pages can take a while and use a good part of your AI plan. Everything lands in one new page, so to undo the import, delete that page.
      </p>
    </div>
  );
}
