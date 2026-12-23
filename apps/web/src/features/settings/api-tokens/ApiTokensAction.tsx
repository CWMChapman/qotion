import { useState, type ReactElement } from "react";
import { isOfflineLoad } from "../offlineError.ts";
import { CreateTokenDialog } from "./components/CreateTokenDialog.tsx";
import { apiTokensStore } from "./store.ts";
import { useApiTokensStore } from "./useStore.ts";

/** The API tokens section's header action, with the create dialog it opens. */
export function ApiTokensAction(): ReactElement {
  const offline = useApiTokensStore((s) => isOfflineLoad(s.error));
  const [dialogOpen, setDialogOpen] = useState(false);
  return (
    <>
      {!offline && (
        <button
          type="button"
          className="settings-btn settings-btn--primary settings-section__action api-tokens-tab__create"
          onClick={() => setDialogOpen(true)}
        >
          New token
        </button>
      )}
      {dialogOpen && (
        <CreateTokenDialog
          onCreate={(input) => apiTokensStore.actions.createToken(input)}
          onClose={() => setDialogOpen(false)}
        />
      )}
    </>
  );
}
