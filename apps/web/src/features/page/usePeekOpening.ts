// The peeked row's open mode: which form the peek takes, and the ways out of it (full page, new tab).
import type { RowId } from "@tn/core/contracts";
import { openRowFullPage, pagePath, setPeekMode, usePeekMode, withQuery, type PeekMode } from "../../common/routing/index.ts";
import { useAccount } from "../account/index.ts";
import type { PeekModeChoice } from "./components/PeekModeMenu.tsx";

export interface PeekOpening {
  shown: "side" | "center";
  mode: PeekMode;
  fullPath: string;
  expand: () => void;
  chooseMode: (choice: PeekModeChoice) => void;
}

export function usePeekOpening({ rowId, viewKey, mobile }: { rowId: RowId; viewKey: string; mobile: boolean }): PeekOpening {
  const account = useAccount();
  const mode = usePeekMode(viewKey);
  const fullPath = pagePath({ n: String(account.accountIndex), slug: account.workspace.slug }, rowId);
  const expand = (): void => {
    const here = `${window.location.pathname}${window.location.search}`;
    openRowFullPage({ rowId, fullPath, peekUrl: withQuery(here, { peek: rowId }), viewKey });
  };
  const chooseMode = (choice: PeekModeChoice): void => {
    if (choice === "tab") {
      window.open(fullPath, "_blank", "noopener");
      return;
    }
    setPeekMode(viewKey, choice);
    if (choice === "full") expand();
  };
  return { shown: mode === "center" && !mobile ? "center" : "side", mode, fullPath, expand, chooseMode };
}
