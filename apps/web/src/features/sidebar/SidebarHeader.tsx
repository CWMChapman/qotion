import type { ReactElement } from "react";
import { AccountSwitcher } from "../account/index.ts";
import "./SidebarMobile.css";

/** The sidebar's workspace header: the account / workspace switcher (its trigger carries `.sb-switcher`). */
export function SidebarHeader(): ReactElement {
  return <AccountSwitcher />;
}
