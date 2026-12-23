import { copyText } from "../../common/clipboard/copyText.ts";
import { sidebarActions } from "./store.ts";

export async function copyLink(href: string): Promise<void> {
  const url = `${window.location.origin}${href}`;
  const copied = await copyText(url);
  sidebarActions.showToast(copied ? "Link copied" : "Couldn't copy the link");
}
