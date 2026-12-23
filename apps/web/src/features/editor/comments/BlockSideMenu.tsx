import { AddBlockButton, DragHandleButton, PortalElementOverride, SideMenu } from "@blocknote/react";
import type { FC, ReactNode } from "react";
import type { SideMenuProps } from "@blocknote/react";
import "./BlockComments.css";

const HANDLE_TITLE = "Drag to move\nClick to open menu";

/**
 * The side menu the page mounts in place of BlockNote's default one: add-block and drag-handle buttons.
 * Commenting is in the handle menu, the selection toolbar and a shortcut. Pass the result to SideMenuController.
 */
export function blockSideMenu(dragHandleMenu?: FC<{ children?: ReactNode }>): FC<SideMenuProps> {
  const BlockSideMenu: FC<SideMenuProps> = (props) => (
    <SideMenu {...props}>
      <AddBlockButton />
      <span className="block-drag-handle" title={HANDLE_TITLE}>
        {/* Portal to the body: inside the page's scroller there is no room on the left and the menu would flip over its block. */}
        <PortalElementOverride target={document.body}>
          <DragHandleButton {...props} dragHandleMenu={dragHandleMenu} />
        </PortalElementOverride>
      </span>
    </SideMenu>
  );
  return BlockSideMenu;
}
