import { useState, type ReactElement } from "react";
import { teamsActions } from "../store.ts";
import { TeamDialog, type TeamDialogValues } from "./TeamDialog.tsx";

/** The create-teamspace dialog, opened by the header action and by the empty state. */
export function CreateTeamDialog({ onClose }: { onClose: () => void }): ReactElement {
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(values: TeamDialogValues): Promise<void> {
    setSubmitting(true);
    try {
      await teamsActions.createTeam({
        name: values.name,
        ...(values.icon !== null ? { icon: values.icon } : {}),
        visibility: values.visibility,
      });
      onClose();
    } catch {
      // The store holds the error for the tab's notice; the dialog stays open for another try.
    } finally {
      setSubmitting(false);
    }
  }

  return <TeamDialog mode="create" busy={submitting} onSubmit={handleSubmit} onClose={onClose} />;
}
