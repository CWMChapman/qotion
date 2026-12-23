import { useState, type ReactElement, type ReactNode } from "react";
import { useIsMobile } from "../../../common/layout/useIsMobile.ts";
import { navigate } from "../../../common/routing/index.ts";
import { IconPage, Sheet } from "../../../common/ui/index.ts";
import "./AncestorsCrumb.css";

export interface Ancestor {
  to: string;
  title: string;
  icon: ReactNode;
}

/** The current page's crumb. A phone shows no other, so tapping it lists the ancestors, root first. */
export function AncestorsCrumb({ ancestors, children }: { ancestors: Ancestor[]; children: ReactNode }): ReactElement {
  const mobile = useIsMobile();
  const [open, setOpen] = useState(false);
  if (!mobile) return <span className="crumb current">{children}</span>;
  return (
    <>
      <button type="button" className="crumb current" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {children}
      </button>
      <Sheet open={open} variant="bottom" title="Location" onClose={() => setOpen(false)}>
        <div className="ancestors">
          {ancestors.map((crumb) => (
            <button
              key={crumb.to}
              type="button"
              className="ancestors__row"
              onClick={() => {
                setOpen(false);
                navigate(crumb.to);
              }}
            >
              <span className="ancestors__icon" aria-hidden="true">
                {crumb.icon ?? <IconPage size={16} />}
              </span>
              <span className="ancestors__title">{crumb.title === "" ? "Untitled" : crumb.title}</span>
            </button>
          ))}
        </div>
      </Sheet>
    </>
  );
}
