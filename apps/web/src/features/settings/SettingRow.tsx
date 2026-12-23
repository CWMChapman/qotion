import { useId, type ReactElement, type ReactNode } from "react";
import { IconWarning } from "../../common/ui/index.ts";
import "./Settings.css";

interface SettingRowProps {
  label: ReactNode;
  description?: ReactNode;
  /** Makes the label a `<label>` for the control with this id. */
  htmlFor?: string;
  /** The control under the text at full width, for lists. */
  stacked?: boolean;
  children?: ReactNode;
}

/** One setting: its name and description on the left, its control on the right. */
export function SettingRow({ label, description, htmlFor, stacked = false, children }: SettingRowProps): ReactElement {
  return (
    <div className={`settings-row${stacked ? " settings-row--stacked" : ""}`}>
      <div className="settings-row__text">
        {htmlFor === undefined ? (
          <div className="settings-row__label">{label}</div>
        ) : (
          <label className="settings-row__label" htmlFor={htmlFor}>
            {label}
          </label>
        )}
        {description !== undefined && <div className="settings-row__description">{description}</div>}
      </div>
      {children !== undefined && <div className="settings-row__control">{children}</div>}
    </div>
  );
}

/** A named sub-group; only for a section that has two or more. */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }): ReactElement {
  const titleId = useId();
  return (
    <section className="settings-group" aria-labelledby={titleId}>
      <h2 id={titleId} className="settings-group__title">{title}</h2>
      {children}
    </section>
  );
}

/** A divided list; its children are `<li>`s. */
export function SettingsList({ children }: { children: ReactNode }): ReactElement {
  return <ul className="settings-list">{children}</ul>;
}

/** A load error or offline notice at the top of a section's body. */
export function SettingsBanner({ children, onRetry }: { children: ReactNode; onRetry?: () => void }): ReactElement {
  return (
    <div className="settings-banner" role="status">
      <IconWarning size={16} />
      <div className="settings-banner__text">{children}</div>
      {onRetry !== undefined && (
        <button type="button" className="settings-btn" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}
