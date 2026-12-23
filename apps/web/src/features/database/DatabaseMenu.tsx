import type { CollectionId } from "@tn/core/contracts";
import { copyLinkWithToast } from "../../common/clipboard/copyText.ts";
import { useIsMobile } from "../../common/layout/useIsMobile.ts";
import { navigate, pagePath, workspacePath } from "../../common/routing/index.ts";
import {
  IconCompose,
  IconCopy,
  IconLink,
  IconMore,
  IconTrash,
  IconPage,
  Menu,
  MenuItem,
  MenuSeparator,
  Popover,
  toastStore,
  useAnchor,
} from "../../common/ui/index.ts";
import { useAccountStore } from "../account/index.ts";
import { databaseActions } from "./store.ts";
import { useDatabase } from "./useStore.ts";

export interface DatabaseMenuProps {
  collectionId: CollectionId;
  disabled: boolean;
  onRename?: () => void;
}

/** The database's own "…" menu, used when the host passes no page actions. */
export function DatabaseMenu({ collectionId, disabled, onRename }: DatabaseMenuProps) {
  const current = useAccountStore((s) => s.current);
  const workspace = useAccountStore((s) => s.workspace);
  const menu = useAnchor();
  const mobile = useIsMobile();
  const collection = useDatabase((s) => s.collections[collectionId]);
  const hidden = collection?.descriptionHidden ?? false;
  // Touch has no hover, so mobile gets the header's "Hide description" / "Show description" here.
  const canToggleDescription = mobile && (collection?.description ?? "") !== "";
  const ws = current !== null && workspace !== null ? { n: String(current.index), slug: workspace.workspace.slug } : null;

  const copyLink = () => {
    menu.close();
    if (ws === null) return;
    void copyLinkWithToast(`${window.location.origin}${pagePath(ws, collectionId)}`, "Couldn't copy link");
  };

  const duplicate = () => {
    menu.close();
    void databaseActions.duplicateCollection(collectionId).then((copyId) => {
      if (copyId !== null && ws !== null) navigate(pagePath(ws, copyId));
    });
  };

  const trash = () => {
    menu.close();
    void databaseActions.trashCollection(collectionId).then((ok) => {
      if (!ok) return;
      if (ws !== null) navigate(workspacePath(ws));
      toastStore.show({
        message: "Moved to Trash",
        action: {
          label: "Undo",
          onAction: async () => {
            const restored = await databaseActions.restoreCollection(collectionId);
            if (restored && ws !== null) navigate(pagePath(ws, collectionId));
          },
        },
      });
    });
  };

  return (
    <>
      <button
        type="button"
        className="icon-btn"
        aria-label="Database actions"
        title="Database actions"
        disabled={disabled}
        onClick={menu.toggle}
      >
        <IconMore />
      </button>
      {menu.isOpen && (
        <Popover anchor={menu.anchor} onClose={menu.close} width={220} align="end">
          <Menu>
            {onRename !== undefined && (
              <MenuItem
                onSelect={() => {
                  menu.close();
                  onRename();
                }}
              >
                <IconCompose size={15} /> Rename
              </MenuItem>
            )}
            <MenuItem onSelect={copyLink}>
              <IconLink size={15} /> Copy link
            </MenuItem>
            {canToggleDescription && (
              <MenuItem
                onSelect={() => {
                  menu.close();
                  databaseActions.setDescriptionHidden(collectionId, !hidden);
                }}
              >
                <IconPage size={15} /> {hidden ? "Show description" : "Hide description"}
              </MenuItem>
            )}
            <MenuItem onSelect={duplicate}>
              <IconCopy size={15} /> Duplicate database
            </MenuItem>
            <MenuSeparator />
            <MenuItem danger onSelect={trash}>
              <IconTrash size={15} /> Move to Trash
            </MenuItem>
          </Menu>
        </Popover>
      )}
    </>
  );
}
