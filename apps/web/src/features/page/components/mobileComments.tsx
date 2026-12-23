import { createContext, useContext, type ReactElement } from "react";
import type { PageId } from "@tn/core/contracts";
import { IconComment } from "../../../common/ui/index.ts";
import { useOpenThreadCount } from "../../comments/index.ts";
import { ActionItem } from "./PageMenuItems.tsx";

/** Opens the comments panel from the page menu; null where the top bar keeps its own button. */
export const MobileComments = createContext<(() => void) | null>(null);

/** "Comments (N)" on a phone, whose top bar has no Comments button. */
export function CommentsItem({ pageId, close }: { pageId: PageId; close: () => void }): ReactElement | null {
  const toggle = useContext(MobileComments);
  const count = useOpenThreadCount(pageId);
  if (toggle === null) return null;
  return (
    <ActionItem
      icon={<IconComment size={16} />}
      label={count > 0 ? `Comments (${count})` : "Comments"}
      onSelect={() => {
        close();
        toggle();
      }}
    />
  );
}
