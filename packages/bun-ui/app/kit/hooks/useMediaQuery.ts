/**
 * Whether a media query matches, kept current as the window resizes: the
 * frame reads it to put a UI's header tools in the nav drawer on a phone.
 */
import { useCallback, useSyncExternalStore } from "react";

/** The phone frame's query: below the kit's 768 px breakpoint, the nav is a drawer. */
export const PHONE_FRAME_QUERY = "(max-width: 767.98px)";

/** Whether `query` matches; `false` where `matchMedia` is missing. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (changed: () => void) => {
      if (typeof window.matchMedia !== "function") return () => {};
      const list = window.matchMedia(query);
      list.addEventListener("change", changed);
      return () => list.removeEventListener("change", changed);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () =>
      typeof window.matchMedia === "function" &&
      window.matchMedia(query).matches,
    () => false,
  );
}
