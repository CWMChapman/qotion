import type { ViewId } from "@tn/core/contracts";
import type { DbRef } from "../../selectors.ts";

export interface ViewTabsProps {
  dbRef: DbRef;
  onSelectView: (id: ViewId) => void;
}
