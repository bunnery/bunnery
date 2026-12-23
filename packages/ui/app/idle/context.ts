/**
 * The embed's context and hook: the session of the nearest
 * `<IdleTimeout>`, and {@link useIdleTimeout}, the handle a host's
 * component reports activity and refusals through.
 */
import type { IdleTimeoutHandle } from "../../lib/idle/embed.ts";
import type { IdleSessionSetup } from "./session";
import { createContext, use, useMemo, useSyncExternalStore } from "react";

/** The session of the nearest {@link IdleTimeout}. */
export const IdleTimeoutContext = createContext<IdleSessionSetup | null>(null);

/** Never subscribed: outside an {@link IdleTimeout}. */
const noSubscribe = () => () => {};

/** See `lib/idle/embed.ts`. */
export function useIdleTimeout(): IdleTimeoutHandle | null {
  const session = use(IdleTimeoutContext);
  const covered = useSyncExternalStore(
    session?.tracker.subscribe ?? noSubscribe,
    () => session?.isOut() ?? false,
    () => true,
  );
  return useMemo(
    () =>
      session === null
        ? null
        : {
            covered,
            report: session.tracker.report,
            refused: session.tracker.refused,
            signOut: session.tracker.signOut,
          },
    [session, covered],
  );
}
