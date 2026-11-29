import { useSyncExternalStore } from "react";

const mobileQuery = typeof window === "undefined" ? null : window.matchMedia("(max-width: 900px)");
const wideQuery = typeof window === "undefined" ? null : window.matchMedia("(min-width: 1380px)");

function subscribe(query: MediaQueryList | null) {
  return (listener: () => void) => {
    if (!query) return () => {};
    query.addEventListener("change", listener);
    return () => query.removeEventListener("change", listener);
  };
}

const subscribeMobile = subscribe(mobileQuery);
const subscribeWide = subscribe(wideQuery);

export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribeMobile, () => mobileQuery?.matches ?? false, () => false);
}

export function useIsWide(): boolean {
  return useSyncExternalStore(subscribeWide, () => wideQuery?.matches ?? false, () => false);
}
