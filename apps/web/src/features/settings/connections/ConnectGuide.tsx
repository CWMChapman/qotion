import { useState } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import { ClaudeCodeSteps, ClaudeDesktopSteps } from "./ClaudeSteps.tsx";
import { CopyBlock } from "../../../common/clipboard/CopyBlock.tsx";
import { detectOs, isLoopbackOrigin, type Os } from "./setupText.ts";
import "./ConnectGuide.css";

type Client = "code" | "desktop";
const CLIENTS: { id: Client; label: string }[] = [
  { id: "code", label: "Claude Code" },
  { id: "desktop", label: "Claude Desktop" },
];
const OSES: { id: Os; label: string }[] = [
  { id: "mac", label: "Mac" },
  { id: "windows", label: "Windows" },
];

/** Arrow keys move between the client tabs, as in any tab list. */
function nextClient(current: Client, key: string): Client | null {
  if (key !== "ArrowLeft" && key !== "ArrowRight") return null;
  return current === "code" ? "desktop" : "code";
}

function ClientTabs({ client, onClient }: { client: Client; onClient: (c: Client) => void }): ReactElement {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const next = nextClient(client, event.key);
    if (next === null) return;
    event.preventDefault();
    onClient(next);
    document.getElementById(`connect-guide-tab-${next}`)?.focus();
  };
  return (
    <div role="tablist" aria-label="Claude app" className="connect-guide__tabs" onKeyDown={onKeyDown}>
      {CLIENTS.map((c) => (
        <button
          key={c.id}
          id={`connect-guide-tab-${c.id}`}
          type="button"
          role="tab"
          aria-selected={client === c.id}
          aria-controls="connect-guide-panel"
          tabIndex={client === c.id ? 0 : -1}
          className="connect-guide__tab"
          onClick={() => onClient(c.id)}
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}

function OsPicker({ os, onOs }: { os: Os; onOs: (os: Os) => void }): ReactElement {
  return (
    <div className="connect-guide__os" role="group" aria-label="Your computer">
      <span>Your computer:</span>
      {OSES.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={os === o.id}
          className="connect-guide__os-option"
          onClick={() => onOs(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Settings → Connections: step-by-step setup for Claude Code and Claude Desktop, on Mac or Windows. */
export function ConnectGuide(): ReactElement {
  const [client, setClient] = useState<Client>("code");
  const [os, setOs] = useState<Os>(() => detectOs(navigator.userAgent));
  const url = `${location.origin}/mcp`;
  return (
    <section className="connect-guide" aria-labelledby="connect-guide-title">
      <h3 id="connect-guide-title" className="connect-guide__title">
        Connect Claude
      </h3>
      <p className="connect-guide__intro">
        Let Claude read and update your pages. Pick the app you use and follow the steps; you do this once per computer.
        {isLoopbackOrigin(location.hostname) && " This address only works on this computer."}
      </p>
      <div className="connect-guide__bar">
        <ClientTabs client={client} onClient={setClient} />
        <OsPicker os={os} onOs={setOs} />
      </div>
      <div id="connect-guide-panel" role="tabpanel" aria-labelledby={`connect-guide-tab-${client}`}>
        {client === "code" ? <ClaudeCodeSteps url={url} os={os} /> : <ClaudeDesktopSteps url={url} os={os} />}
      </div>
      {client === "code" && (
        <>
          <p className="connect-guide__address">Qotion's MCP address, for other apps:</p>
          <CopyBlock label="MCP server URL" text={url} />
        </>
      )}
    </section>
  );
}
