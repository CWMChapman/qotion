import { useEffect, useState } from "react";
import { accountActions } from "./store.ts";
import { useAccountStore } from "./useStore.ts";

/**
 * Whether the server serves MCP (`meta.capabilities.mcp`), which it does not on an insecure origin. Null while that is
 * being asked; true when asking failed, because what it gates has its own offline and error states.
 */
export function useMcpAvailable(): boolean | null {
  const meta = useAccountStore((state) => state.meta);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (meta === null) accountActions.loadMeta().catch(() => setFailed(true));
  }, [meta]);
  if (meta === null) return failed ? true : null;
  return meta.capabilities.mcp !== false;
}
