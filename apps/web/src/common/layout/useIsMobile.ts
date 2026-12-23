import { useSyncExternalStore } from "react";

const MOBILE_MEDIA_QUERY = "(max-width: 768px)";

function subscribeToMobile(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const mediaQuery = window.matchMedia(MOBILE_MEDIA_QUERY);
  mediaQuery.addEventListener("change", onChange);
  return () => mediaQuery.removeEventListener("change", onChange);
}

function getMobileSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia(MOBILE_MEDIA_QUERY).matches;
}

function getMobileServerSnapshot(): boolean {
  return false;
}

/** Reactive viewport breakpoint matching the mobile CSS media query (`<= 768px`). */
export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribeToMobile, getMobileSnapshot, getMobileServerSnapshot);
}
