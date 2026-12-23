import type { DeviceAccount } from "@tn/core/contracts";
import type { ReactElement } from "react";

interface AccountPickerProps {
  accounts: readonly DeviceAccount[];
  selectedIndex: number;
  disabled: boolean;
  onChange: (index: number) => void;
}

export function AccountPicker({ accounts, selectedIndex, disabled, onChange }: AccountPickerProps): ReactElement {
  const selected = accounts.find((account) => account.index === selectedIndex);
  return (
    <>
      <label className="invite__picker">
        <span className="invite__label">Account</span>
        <select
          className="invite__select"
          value={selectedIndex}
          disabled={disabled}
          onChange={(event) => onChange(Number(event.target.value))}
        >
          {accounts.map((account) => (
            <option key={account.userId} value={account.index}>
              {account.name} ({account.email})
            </option>
          ))}
        </select>
      </label>
      {selected !== undefined ? <p className="invite__email">{selected.email}</p> : null}
    </>
  );
}
