import { useEffect, useRef } from "react";

/** The tab title of a screen that names none. */
export const APP_TITLE = "Qotion";

interface Claim {
  title: string;
  overlay: boolean;
}

/** One claim per mounted caller, oldest first: unmounting hands the tab back to the one below. */
const claims: Claim[] = [];

function apply(): void {
  document.title = (claims.findLast((claim) => claim.overlay) ?? claims.at(-1))?.title ?? APP_TITLE;
}

/**
 * Names the tab while the calling screen is mounted. An `overlay` (a modal) stays on top of the page
 * under it, even when that page loads or renames itself later.
 */
export function useDocumentTitle(title: string, { overlay = false }: { overlay?: boolean } = {}): void {
  const claim = useRef<Claim>({ title, overlay });

  useEffect(() => {
    const own = claim.current;
    claims.push(own);
    return () => {
      claims.splice(claims.indexOf(own), 1);
      apply();
    };
  }, []);

  useEffect(() => {
    claim.current.title = title;
    apply();
  }, [title]);
}
