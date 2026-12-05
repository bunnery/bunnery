/**
 * What the security UI shares about its idle guard beyond the guard itself
 * (PR-IT5): the tabs' channel name, and whether the page is covered (the
 * live stream and the client hold their calls while it is).
 */
import { useSyncExternalStore } from "react";
import { isIdleCovered, useIdleTracker } from "../../kit/idle/context";

/** The `BroadcastChannel` the security UI's tabs share, per API (plan §9.5). */
export function idleChannelName(apiBase: string): string {
  return `bun-ui:security:idle:${apiBase}`;
}

/** Whether the nearest idle guard covers the page; `false` outside one. */
export function useIdleCovered(): boolean {
  const tracker = useIdleTracker();
  return useSyncExternalStore(
    tracker?.subscribe ?? noSubscribe,
    () => (tracker === null ? false : isIdleCovered(tracker.getSnapshot())),
    () => false,
  );
}

/** A store that never changes. */
function noSubscribe(): () => void {
  return () => {};
}
