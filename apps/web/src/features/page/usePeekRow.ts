import { useEffect, useState } from "react";
import { PageId, type CollectionId, type RowId } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import { useAccount } from "../account/index.ts";
import { databaseSelectors, useDatabase } from "../database/index.ts";
import { pageApi } from "./api.ts";
import { rowCollectionOf } from "./rowCollection.ts";

export type PeekRowState = "ready" | "loading" | "missing" | "trashed" | "unavailable";

type Lookup = { rowId: RowId; state: PeekRowState };

/**
 * Whether the peeked row can be shown. A row absent from the loaded database is looked up as a page, to tell a
 * trashed row from an unknown one (a just-duplicated row is neither: it stays "loading" until it arrives).
 */
export function usePeekRow(rowId: RowId, collectionId: CollectionId): PeekRowState {
  const { accountIndex, userId, workspace } = useAccount();
  // A trashed row stays in the store (its page still shows it), but the peek must not treat it as present.
  const trashed = useDatabase((s) => databaseSelectors.isRowTrashed(s, rowId));
  const present = useDatabase((s) => s.rows[rowId] !== undefined) && !trashed;
  const loaded = useDatabase((s) => s.status[collectionId] === "ready");
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const absent = loaded && !present && !trashed;

  useEffect(() => {
    if (!absent) return;
    let live = true;
    const done = (state: PeekRowState): void => {
      if (live) setLookup({ rowId, state });
    };
    pageApi.get({ account: accountIndex, userId, workspaceId: workspace.id }, PageId.parse(rowId)).then(
      ({ page }) => {
        if (rowCollectionOf(page) !== collectionId) done("missing");
        else done(page.trashedAt != null ? "trashed" : "loading");
      },
      (error: unknown) => done(error instanceof ApiError && (error.status === 404 || error.status === 403) ? "missing" : "unavailable"),
    );
    return () => {
      live = false;
      setLookup(null);
    };
  }, [absent, rowId, collectionId, accountIndex, userId, workspace.id]);

  if (trashed) return "trashed";
  if (present) return "ready";
  return absent && lookup?.rowId === rowId ? lookup.state : "loading";
}
