import { useState, type ReactElement, type ReactNode } from "react";
import { useIsMobile } from "../../common/layout/useIsMobile.ts";
import { FIXTURE_WORKSPACE, navigate, useDocumentTitle, workspacePath } from "../../common/routing/index.ts";
import { IconChevronLeft, IconChevronRight, IconClose } from "../../common/ui/index.ts";
import { useAccountStore } from "../account/index.ts";
import { Avatar } from "./account/Avatar.tsx";
import { SettingsModal } from "./SettingsModal.tsx";
import { SettingsNavGroups } from "./SettingsNavGroups.tsx";
import { closeSettings } from "./settingsReturn.ts";
import { settingsTabs, type SettingsTab } from "./tabs.ts";
import { WorkspaceIdentity } from "./WorkspaceIdentity.tsx";
import "./Settings.css";
import "./SettingsMobile.css";

interface SettingsViewProps {
  tab: string | undefined;
}

/** Marks the section's history entry as pushed from the list, so its back button can pop it. */
function openSection(to: string): void {
  navigate(to);
  window.history.replaceState({ ...window.history.state, tnSettingsList: true }, "");
}

function backToList(): void {
  const state: unknown = window.history.state;
  if (typeof state === "object" && state !== null && "tnSettingsList" in state) window.history.back();
  else navigate(workspacePath(FIXTURE_WORKSPACE, "settings"), { replace: true });
}

/** The full-height sheet: a header with one button and the one title, then a scrolling body. */
function SettingsSheet({ title, start, children }: { title: string; start: ReactNode; children: ReactNode }): ReactElement {
  // Slides in when Settings opens, not between the list and a section (the old sheet is still in the DOM then).
  const [entering] = useState(() => document.querySelector(".settings-sheet") === null);
  const [scrolled, setScrolled] = useState(false);
  useDocumentTitle("Settings");
  return (
    <div className={`settings settings-sheet${entering ? " settings-sheet--enter" : ""}`}>
      <header className={`settings-sheet__header${scrolled ? " settings-sheet__header--scrolled" : ""}`}>
        {start}
        <h1 className="settings-sheet__title">{title}</h1>
      </header>
      <div className="settings-sheet__body" onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 0)}>
        {children}
      </div>
    </div>
  );
}

function ListRow({ entry }: { entry: SettingsTab }): ReactElement {
  const user = useAccountStore((s) => s.current?.user ?? null);
  const to = workspacePath(FIXTURE_WORKSPACE, `settings/${entry.id}`);
  const account = entry.id === "account" && user !== null;
  const Icon = entry.icon;
  return (
    <a
      href={to}
      className="settings__row"
      aria-label={account ? `My account, ${user.name}` : undefined}
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        openSection(to);
      }}
    >
      <span className="settings__row-icon">
        {account ? <Avatar name={user.name} image={user.image} /> : Icon !== undefined && <Icon size={20} />}
      </span>
      <span className="settings__row-label">{account ? user.name : entry.label}</span>
      <IconChevronRight size={16} />
    </a>
  );
}

/** Mobile `/settings`: one row per section. */
function SettingsSectionList(): ReactElement {
  const close = (
    <button type="button" className="settings-sheet__button" aria-label="Close settings" onClick={closeSettings}>
      <IconClose size={18} />
    </button>
  );
  return (
    <SettingsSheet title="Settings" start={close}>
      <nav className="settings__list" aria-label="Settings sections">
        <SettingsNavGroups link={(entry) => <ListRow key={entry.id} entry={entry} />} />
      </nav>
    </SettingsSheet>
  );
}

/** Mobile section screen: back to the list, the section's name in the header, then its panel. */
function SettingsSection({ tab }: { tab: SettingsTab }): ReactElement {
  const back = (
    <button type="button" className="settings-sheet__button settings__back" aria-label="Back to settings" onClick={backToList}>
      <IconChevronLeft size={20} />
    </button>
  );
  const action = tab.action?.();
  return (
    <SettingsSheet title={tab.label} start={back}>
      <div className="settings__content settings-sheet__content">
        {tab.group === "workspace" && <WorkspaceIdentity place="page" />}
        <p className="settings-section__subtitle">{tab.subtitle}</p>
        {action}
        {tab.render()}
      </div>
    </SettingsSheet>
  );
}

/** Settings screen: a modal on desktop, a sheet on mobile URLs. */
export function SettingsView({ tab }: SettingsViewProps): ReactElement {
  const mobile = useIsMobile();
  if (!mobile) return <SettingsModal tab={tab} />;
  const section = settingsTabs.find((entry) => entry.id === tab);
  return section === undefined ? <SettingsSectionList /> : <SettingsSection key={section.id} tab={section} />;
}
