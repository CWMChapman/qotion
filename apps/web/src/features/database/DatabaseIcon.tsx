import { Popover, useAnchor } from "../../common/ui/index.ts";

export interface DatabaseIconProps {
  icon: string | null;
  onChange: (icon: string | null) => void;
}

/** The database's page icon, or "Add icon"; both open a one-emoji input. */
export function DatabaseIcon({ icon, onChange }: DatabaseIconProps) {
  const menu = useAnchor();

  const submit = (raw: string) => {
    const first = [...new Intl.Segmenter().segment(raw.trim())][0]?.segment;
    if (first === undefined) return;
    onChange(first);
    menu.close();
  };

  return (
    <>
      {icon === null ? (
        <button type="button" className="db-header-control" onClick={menu.toggle}>
          Add icon
        </button>
      ) : (
        <button type="button" className="db-header-icon" aria-label="Change database icon" onClick={menu.toggle}>
          {icon}
        </button>
      )}
      {menu.isOpen && (
        <Popover anchor={menu.anchor} onClose={menu.close} width={224} align="start">
          <form
            className="db-icon-form"
            onSubmit={(event) => {
              event.preventDefault();
              submit(String(new FormData(event.currentTarget).get("icon") ?? ""));
            }}
          >
            <input name="icon" aria-label="Icon emoji" placeholder="Type an emoji" autoFocus autoComplete="off" />
            {icon !== null && (
              <button
                type="button"
                className="db-header-control"
                onClick={() => {
                  onChange(null);
                  menu.close();
                }}
              >
                Remove icon
              </button>
            )}
          </form>
        </Popover>
      )}
    </>
  );
}
