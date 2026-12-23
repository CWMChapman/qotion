import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactElement, type RefObject } from "react";
import { FIXTURE_WORKSPACE, navigate, useDocumentTitle, workspacePath } from "../../common/routing/index.ts";
import { IconClose, useFocusTrap } from "../../common/ui/index.ts";
import { useAccountStore } from "../account/index.ts";
import { Avatar } from "./account/Avatar.tsx";
import { SettingsNavGroups } from "./SettingsNavGroups.tsx";
import { closeSettings } from "./settingsReturn.ts";
import { settingsTabs, type SettingsTab } from "./tabs.ts";
import { WorkspaceIdentity } from "./WorkspaceIdentity.tsx";
import "./Settings.css";

const TITLE_ID = "settings-section-title";
/** Menus and popovers that are portaled out of the dialog and handle their own focus and Escape. */
const LAYERS = ".popover, [role='menu']";

/** The focus trap's root: the layer holding focus, if one is open above the dialog, else the dialog. */
function useTrapRoot(dialog: RefObject<HTMLDivElement | null>): RefObject<HTMLElement | null> {
  return useMemo(
    () => ({
      get current(): HTMLElement | null {
        return document.activeElement?.closest<HTMLElement>(LAYERS) ?? dialog.current;
      },
    }),
    [dialog],
  );
}

/** A deep link has no opener to give focus back to: `main` takes it. */
function useFocusMainWithoutOpener(): void {
  const [hadOpener] = useState(() => document.activeElement !== null && document.activeElement !== document.body);
  useEffect(() => {
    if (hadOpener) return;
    return () => {
      const main = document.querySelector("main");
      if (main === null) return;
      main.tabIndex = -1;
      main.focus();
    };
  }, [hadOpener]);
}

/** Closes on a press that starts and ends on the backdrop, not on a drag out of the dialog. */
function useBackdropClose() {
  const pressed = useRef(false);
  return {
    onMouseDown: (event: MouseEvent) => {
      pressed.current = event.target === event.currentTarget;
    },
    onMouseUp: (event: MouseEvent) => {
      if (pressed.current && event.target === event.currentTarget) closeSettings();
      pressed.current = false;
    },
  };
}

/** One nav item. Switching sections replaces the entry, so Settings is one step of history. */
function NavItem({ entry, active }: { entry: SettingsTab; active: boolean }): ReactElement {
  const user = useAccountStore((s) => s.current?.user ?? null);
  const to = workspacePath(FIXTURE_WORKSPACE, `settings/${entry.id}`);
  const account = entry.id === "account" && user !== null;
  const Icon = entry.icon;
  return (
    <a
      href={to}
      className={`settings__tab${active ? " settings__tab--active" : ""}`}
      aria-current={active ? "page" : undefined}
      aria-label={account ? `My account, ${user.name}` : undefined}
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (!active) navigate(to, { replace: true });
      }}
    >
      {account ? <Avatar name={user.name} image={user.image} /> : Icon !== undefined && <Icon size={18} />}
      <span className="settings__tab-label">{account ? user.name : entry.label}</span>
    </a>
  );
}

/** Desktop Settings: a centred modal with the section nav and the active section. */
export function SettingsModal({ tab }: { tab: string | undefined }): ReactElement {
  const active = settingsTabs.find((entry) => entry.id === tab) ?? settingsTabs[0];
  const dialog = useRef<HTMLDivElement>(null);
  const trapRoot = useTrapRoot(dialog);
  useDocumentTitle("Settings", { overlay: true });
  useFocusMainWithoutOpener();
  useFocusTrap(trapRoot, {
    // The dialog, not the active item: no ring on open; the first Tab shows one.
    initialFocus: dialog,
    onEscape: () => {
      if (document.querySelector(LAYERS) === null) closeSettings();
    },
  });
  const backdrop = useBackdropClose();
  return (
    <div className="settings-backdrop" {...backdrop}>
      <div ref={dialog} tabIndex={-1} className="settings settings-modal" role="dialog" aria-modal="true" aria-labelledby={TITLE_ID}>
        <nav className="settings__tabs settings-nav" aria-label="Settings sections">
          <SettingsNavGroups
            link={(entry) => <NavItem key={entry.id} entry={entry} active={entry.id === active?.id} />}
          />
        </nav>
        <div className="settings-pane">
          <div className="settings__content settings__panel settings-pane__inner">
            {active?.group === "workspace" && <WorkspaceIdentity place="page" />}
            <header className="settings-section__header">
              <div>
                <h1 id={TITLE_ID} className="settings-section__title">
                  {active?.label}
                </h1>
                <p className="settings-section__subtitle">{active?.subtitle}</p>
              </div>
              {active?.action?.()}
            </header>
            {active?.render()}
          </div>
        </div>
        <button type="button" className="settings-modal__close" aria-label="Close settings" onClick={closeSettings}>
          <IconClose size={16} />
        </button>
      </div>
    </div>
  );
}
