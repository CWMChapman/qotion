import type { MouseEvent, ReactElement, ReactNode } from "react";
import { navigate } from "./router.ts";

interface LinkProps {
  to: string;
  className?: string;
  title?: string;
  children: ReactNode;
  onClick?: () => void;
  /** Replaces the current history entry: switching workspace/account must not leave a Back target. */
  replace?: boolean;
}

/** In-app link: plain left-click goes through the History router; modified clicks stay native. */
export function Link({ to, className, title, children, onClick, replace = false }: LinkProps): ReactElement {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to, { replace });
    onClick?.();
  };
  return (
    <a href={to} className={className} title={title} onClick={handleClick}>
      {children}
    </a>
  );
}
