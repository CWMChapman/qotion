import type { ReactElement, ReactNode } from "react";
import { useMcpAvailable } from "../account/index.ts";

interface McpGateProps {
  /** Names the section in the explanation. Without it an unavailable gate renders nothing (header actions). */
  feature?: "Connections" | "API tokens";
  children: ReactNode;
}

/**
 * Renders `children` only where the server serves MCP: an insecure origin has no
 * token or grant routes, so asking them would only show errors.
 */
export function McpGate({ feature, children }: McpGateProps): ReactElement | null {
  const available = useMcpAvailable();
  if (available === null) return null;
  if (available) return <>{children}</>;
  if (feature === undefined) return null;
  return (
    <p className="settings-unavailable">
      {feature} need a secure address. Open Qotion over HTTPS to use {feature === "Connections" ? "connected apps" : "API tokens"}.
    </p>
  );
}
