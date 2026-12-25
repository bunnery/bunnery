/**
 * The idle timeout in the security UI (idle-timeout plan §9): the kit's
 * {@link IdleGuard} around the app, over the API's session routes
 * (`idleCalls.ts`).
 *
 * - A call the API refuses for the idle timeout (`401 session_expired` or
 *   `session_locked`, `client.onSessionRefused`) goes to the tracker, never
 *   to the sign-in redirect (`providers.tsx` keeps it from there).
 * - While the page is covered (checked, locked or signed out) the client
 *   holds every call, so no screen polls, and the live stream is closed
 *   (`useIdleCovered`, in `LiveProvider`); uncovered, every query is read
 *   afresh and the stream opens again.
 * - Opening another screen reports `navigation`, a change of the address
 *   bar's query on the same screen (a filter, a search, the next page)
 *   reports `read` ({@link IdleActivityReporter}).
 * - Signed out, it uses the host's `unauthorized` redirect or
 *   `onUnauthorized` callback; with neither, the signed-out screen says how
 *   long the timeout was.
 * - Another person signed in meanwhile: the cache is dropped and the app
 *   starts afresh.
 */
import type { ReactNode } from "react";
import type { IdleTracker } from "../../kit/idle/tracker";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useUnauthorizedRedirect } from "@bunnery/ui/docs/embed/unauthorized";
import { useIdleTracker } from "../../kit/idle/context";
import { IdleGuard } from "../../kit/idle/IdleGuard";
import { createIdleTracker } from "../../kit/idle/tracker";
import { dataOf } from "../api/client";
import { queryKeys } from "../api/keys";
import { useSecurityClient, useUiConfig } from "../context";
import { useLocation } from "../routing";
import { useText } from "../../kit/i18n/context";
import { IDLE_TEXT } from "../../kit/idle/text";
import { useIdleWords } from "../../kit/idle/words";
import { fillIdleText } from "./idleText";
import { idleChannelName } from "./idleState";
import { securityIdleCalls } from "./idleCalls";
import { SESSION_TEXT } from "./text";

/** Props of {@link SecurityIdle}. */
export interface SecurityIdleProps {
  /** The app. */
  children: ReactNode;
  /** Mounted in a host's page (`mountSecurityUi`): the lock replaces the UI only, and the host owns the address bar. */
  embedded: boolean;
}

/** See the module's description. */
export function SecurityIdle({ children, embedded }: SecurityIdleProps) {
  const api = useSecurityClient();
  const config = useUiConfig();
  const queryClient = useQueryClient();
  const unauthorized = useUnauthorizedRedirect();
  const unauthorizedRef = useRef(unauthorized);
  unauthorizedRef.current = unauthorized;
  // Whether the person chose to sign out, so the signed-out screen does not
  // blame inactivity.
  const [byPerson, setByPerson] = useState(false);
  const [{ tracker, calls }] = useState(() => {
    const calls = securityIdleCalls(api);
    const inner = createIdleTracker(calls, {
      channel: idleChannelName(config.apiBase),
      onSignedOut: () => {
        unauthorizedRef.current.report(401);
      },
      // Drops what the previous person read, keeping the queries the screens
      // observe: `clear()` would orphan them, and each orphan's garbage
      // collection timer would outlive the UI (the mounts' and embeds'
      // leak tests).
      onIdentityChange: () => {
        queryClient.getMutationCache().clear();
        void queryClient.resetQueries();
      },
    });
    const tracker: IdleTracker = {
      ...inner,
      signOut: () => {
        setByPerson(true);
        inner.signOut();
      },
    };
    return { tracker, calls };
  });

  useEffect(() => api.onSessionRefused(tracker.refused), [api, tracker]);

  // Re-rendered on each phase: the signed-out sentence reads the timeout
  // the answers showed. Every call is held while covered, and everything is
  // read afresh once uncovered.
  const phase = useSyncExternalStore(
    tracker.subscribe,
    () => tracker.getSnapshot().phase,
    () => "checking" as const,
  );
  const covered =
    phase === "covered" || phase === "locked" || phase === "signedOut";
  const wasCovered = useRef(false);
  useEffect(() => {
    api.hold(covered);
    if (wasCovered.current && !covered) void queryClient.invalidateQueries();
    wasCovered.current = covered;
  }, [api, covered, queryClient]);
  useEffect(() => () => api.hold(false), [api]);

  const tSession = useText(SESSION_TEXT);
  // Who is signed in, for the lock screen: what the app has read, never a
  // call of its own (a locked session would refuse it).
  const me = useQuery({
    queryKey: queryKeys.me(),
    queryFn: ({ signal }) =>
      dataOf(api.client.get("/operators/me", { signal })),
    enabled: false,
  });
  const who =
    me.data === undefined
      ? undefined
      : me.data.name === null || me.data.name === me.data.id
        ? me.data.id
        : tSession("who", { name: me.data.name, id: me.data.id });

  const timeoutMs = calls.timeoutMs();
  // The host's wording (`idleText`), placeholders filled; the messages else.
  const t = useText(IDLE_TEXT);
  const words = useIdleWords();
  const text = config.idleText;
  const fill = (template: string) =>
    fillIdleText(template, {
      app: config.title,
      duration: timeoutMs === null ? t("aWhile") : words.duration(timeoutMs),
    });
  const signedOutMessage = byPerson
    ? t("signedOutByPerson")
    : text.signedOut !== undefined
      ? fill(text.signedOut)
      : timeoutMs === null
        ? t("signedOutNoActivity", { app: config.title })
        : t("signedOut", {
            duration: words.duration(timeoutMs),
            app: config.title,
          });

  return (
    <IdleGuard
      tracker={tracker}
      appName={config.title}
      brand={config.brand ?? null}
      who={who}
      ownsPage={!embedded}
      hideQuery={!embedded}
      signedOutMessage={signedOutMessage}
      {...(text.coveredTitle === undefined
        ? {}
        : { coveredTitle: fill(text.coveredTitle) })}
      {...(text.warningTitle === undefined
        ? {}
        : { warningTitle: fill(text.warningTitle) })}
      {...(text.lockTitle === undefined
        ? {}
        : { lockTitle: fill(text.lockTitle) })}
    >
      {children}
    </IdleGuard>
  );
}

/**
 * Reports what the address bar shows the person did: another screen is
 * `navigation`, a new query on the same screen (a filter, a search, the
 * next page) is `read`. The first location is neither.
 */
export function IdleActivityReporter() {
  const tracker = useIdleTracker();
  const { path: pathname, search } = useLocation();
  const last = useRef<{ pathname: string | null; search: string } | null>(null);
  useEffect(() => {
    const before = last.current;
    last.current = { pathname, search };
    if (before === null || tracker === null) return;
    if (before.pathname !== pathname) tracker.report("navigation");
    else if (before.search !== search) tracker.report("read");
  }, [tracker, pathname, search]);
  return null;
}
