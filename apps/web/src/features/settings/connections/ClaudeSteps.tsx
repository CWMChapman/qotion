import type { ReactElement } from "react";
import { CopyBlock } from "../../../common/clipboard/CopyBlock.tsx";
import {
  claudeCodeCommand,
  claudeCodePrompt,
  claudeDesktopConfig,
  DESKTOP_EXTENSION_PATH,
  isPublicHttps,
  SERVER_NAME,
  TRY_PROMPT,
  type Os,
} from "./setupText.ts";

interface StepsProps {
  url: string;
  os: Os;
}

const SIGN_IN_STEP = "Your browser opens Qotion. Sign in, tick the workspaces Claude may use, and click Allow.";
const SHELL: Record<Os, string> = { mac: "Terminal", windows: "PowerShell" };

function OpenShell({ os }: { os: Os }): ReactElement {
  return os === "windows" ? (
    <>
      Open PowerShell: press the <kbd>Windows</kbd> key, type <strong>PowerShell</strong> and press Enter.
    </>
  ) : (
    <>
      Open Terminal: press <kbd>Cmd</kbd>+<kbd>Space</kbd>, type <strong>Terminal</strong> and press Return.
    </>
  );
}

export function ClaudeCodeSteps({ url, os }: StepsProps): ReactElement {
  const enter = os === "windows" ? "Enter" : "Return";
  return (
    <>
      <ol className="connect-guide__steps">
        <li>
          <OpenShell os={os} /> Claude Code must already be installed.
        </li>
        <li>
          Paste this command and press {enter}. It adds Qotion to Claude Code in every folder.
          <CopyBlock label={`Command for ${SHELL[os]}`} text={claudeCodeCommand(url)} />
        </li>
        <li>
          Type <code>claude</code> and press {enter}. In Claude Code, type <code>/mcp</code>, choose{" "}
          <strong>{SERVER_NAME}</strong>, then choose <strong>Authenticate</strong>.
        </li>
        <li>{SIGN_IN_STEP}</li>
        <li>
          Back in Claude Code, try:
          <CopyBlock label="Prompt to try" text={TRY_PROMPT} />
        </li>
      </ol>
      <p className="connect-guide__tip">
        Already in Claude Code? Paste this message instead of steps 1 and 2:
      </p>
      <CopyBlock label="Message for Claude Code" text={claudeCodePrompt(url)} />
    </>
  );
}

/** Claude Desktop: the config-file route with the pinned `mcp-remote` bridge; the extension is the secondary option. */
export function ClaudeDesktopSteps({ url, os }: StepsProps): ReactElement {
  return (
    <>
      <ol className="connect-guide__steps">
        <li>
          Install <a className="connect-guide__link" href="https://nodejs.org/en/download">Node.js LTS</a> if you don't
          have it; Claude Desktop runs the bridge with it.
        </li>
        <li>
          In Claude Desktop, open <strong>Settings → Developer → Edit Config</strong>. This opens{" "}
          <code>claude_desktop_config.json</code>.
        </li>
        <li>
          Paste this under <code>mcpServers</code>. If the file already has a <code>mcpServers</code> block, add Qotion
          inside it; don't replace the other entries.
          <CopyBlock label="Claude Desktop config" text={claudeDesktopConfig(url, os)} />
        </li>
        <li>Quit Claude Desktop completely and reopen it.</li>
        <li>{SIGN_IN_STEP}</li>
        <li>
          Start a new chat and try:
          <CopyBlock label="Prompt to try" text={TRY_PROMPT} />
        </li>
      </ol>
      <p className="connect-guide__tip">
        Prefer one-click?{" "}
        <a className="connect-guide__link" href={DESKTOP_EXTENSION_PATH} download="qotion.mcpb">
          Download the Qotion extension
        </a>{" "}
        (qotion.mcpb). It may not install on some Claude Desktop versions; if it doesn't, use the steps above.
      </p>
      {isPublicHttps(url) ? (
        <p className="connect-guide__tip">
          This address is public HTTPS on port 443, so you can also use{" "}
          <strong>Settings → Connectors → Add custom connector</strong>.
        </p>
      ) : (
        <p className="connect-guide__tip">
          Don't use <strong>Settings → Connectors → Add custom connector</strong>: custom connectors connect from
          Anthropic's servers, which can't reach this Qotion address.
        </p>
      )}
    </>
  );
}
