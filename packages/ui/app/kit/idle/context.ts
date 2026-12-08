/** What the idle guard shares with the UI inside it (`IdleGuard.tsx`). */
import type { IdleSnapshot, IdleTracker } from "./tracker";
import { createContext, use } from "react";

/** How long the covered screens take to fade, ms (`idle.css` uses the same). */
export const IDLE_FADE_MS = 200;

/** The tracker of the nearest guard. */
export const IdleContext = createContext<IdleTracker | null>(null);

/** The nearest guard's tracker, or `null` outside one: a screen reports `navigation` and `read` through it. */
export function useIdleTracker(): IdleTracker | null {
  return use(IdleContext);
}

/** Whether the page is covered (being checked, locked or signed out): a UI stops polling while it is. */
export function isIdleCovered(snapshot: IdleSnapshot): boolean {
  return (
    snapshot.phase === "covered" ||
    snapshot.phase === "locked" ||
    snapshot.phase === "signedOut"
  );
}
