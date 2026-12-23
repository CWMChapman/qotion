import { useMemo } from "react";
import { type PropertyDefParsed, type ViewConfigParsed, type ViewId, parsePropertyDef, parseViewConfig } from "@tn/core/contracts";
import { liveViewConfig } from "@tn/core/domain";
import { type DbRef, databaseSelectors } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";

/** The view's parsed config; a document the reader rejects shows no tree rather than crashing the toolbar. */
export function useViewConfig(viewId: ViewId): ViewConfigParsed | undefined {
  const view = useDatabase((s) => databaseSelectors.view(s, viewId));
  return useMemo(() => {
    if (view === undefined) return undefined;
    try {
      return parseViewConfig(view.config);
    } catch {
      return undefined;
    }
  }, [view]);
}

/** The view's config as it applies now (see `liveViewConfig`). For reading, never for saving. */
export function useLiveViewConfig({ collectionId, viewId }: DbRef): ViewConfigParsed | undefined {
  const stored = useViewConfig(viewId);
  const schema = useDatabase((s) => databaseSelectors.schema(s, collectionId));
  return useMemo(() => (stored === undefined ? undefined : liveViewConfig(stored, schema)), [stored, schema]);
}

/** The collection's property definitions in position order. Stable while the property list is unchanged. */
export function useDefs(collectionId: DbRef["collectionId"]): PropertyDefParsed[] {
  const props = useDatabase((s) => s.properties[collectionId]);
  return useMemo(() => (props ?? []).map((p) => parsePropertyDef(p.def)), [props]);
}
