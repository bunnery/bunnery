/**
 * The idle guard (idle-timeout plan §9): wraps a UI, starts its
 * {@link IdleTracker}, and shows the popup, the lock screen and the signed
 * out screen as the tracker says.
 *
 * **Covering takes the page out of the document** (§9.2): the UI renders into
 * a stage element that is removed while the session is locked, being
 * checked or signed out, so nothing of it can be revealed by deleting an
 * overlay. React keeps rendering into the removed element, so typed input,
 * selects and an open dialog's fields survive; what the browser loses there
 * (an open modal dialog's top layer, scroll positions, focus) is put back by
 * hand on uncovering (evidence `shield.ts`). If a different person signed in
 * meanwhile, the kept page is thrown away and rendered afresh.
 *
 * Until the first answer the UI is not rendered at all, so reloading a
 * locked page shows the lock screen and loads nothing else.
 *
 * Only the overlay fades (in and out, 200 ms, none under reduced motion);
 * the page's data goes at once.
 *
 * **A host's own page** (`mountIdleTimeout`, `@bunnery/ui/idle/mount`) passes
 * its app's element as `stage` instead of `children`: the guard takes that
 * element out of the document the same way while the page is covered, and
 * before the first answer, and puts it back where it was. The host's own
 * renderer keeps rendering into it meanwhile.
 */
import type { ReactNode } from "react";
import type { IdleSnapshot, IdleTracker } from "./tracker";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "../components/Button";
import { Spinner } from "../components/Spinner";
import { IDLE_FADE_MS, IdleContext, isIdleCovered } from "./context";
import { IdleLock } from "./IdleLock";
import { useText } from "../i18n/context";
import { IDLE_TEXT } from "./text";
import { IdleWarning } from "./IdleWarning";
import type { ResolvedUiBrand } from "../../../lib/kit/browser/brand.ts";

/** Props of {@link IdleGuard}. */
export interface IdleGuardProps {
  /** The tracker over the UI's four calls; started on mount, stopped on unmount. */
  tracker: IdleTracker;
  /** The UI. Not rendered when {@link IdleGuardProps.stage} is given. */
  children?: ReactNode;
  /**
   * A host's element to take out of the document while the page is covered
   * (and before the first answer), in place of rendering `children`: a host
   * app's root, rendered by the host itself. Put back where it was when the
   * page is uncovered, and when the guard unmounts. Default: none, the
   * guard renders `children` in a stage of its own.
   */
  stage?: HTMLElement;
  /**
   * Places the popup and the covering screens elsewhere, as a React portal
   * (`(screens) => createPortal(screens, root)`), instead of beside the UI:
   * a host's own React app (`@bunnery/ui/idle/embed`) puts them in a
   * `<div data-bun-ui="idle">` of its own, so the scoped stylesheet reaches
   * them and none of it reaches the host's page. A function, so the kit
   * never imports `react-dom` itself (a test importing the guard must not
   * evaluate it before the DOM exists). Default: none, they render beside
   * the UI.
   */
  placeScreens?: (screens: ReactNode) => ReactNode;
  /** The UI's name in the lock screen's title: `"Security"` gives "Security is locked". Default: the `kit.idle.thisPage` message, "This page" in English. */
  appName?: string;
  /** The app's brand (the `brand` option): its logo above the lock screen's title. Default: none. */
  brand?: ResolvedUiBrand | null;
  /** Who is signed in, shown on the lock screen ("Ada Obi (ada@example.com)"). */
  who?: string;
  /** Whether the guard is the page's main content: its screens are a `<main>`. `false` inside a host's page. Default `true`. */
  ownsPage?: boolean;
  /** Hide the address bar's query and hash while covered (they can hold an IP address), and put them back after. Only for a UI that owns the address bar. Default `false`. */
  hideQuery?: boolean;
  /** The tab's title while covered. Default: the `kit.idle.coveredTitle` message, "<appName> is locked" in English. */
  coveredTitle?: string;
  /** The warning popup's heading. Default: the `kit.idle.warningTitle` message, "<appName> is checking that you are still there" in English. */
  warningTitle?: string;
  /** The lock screen's heading. Default: the `kit.idle.lockTitle` message, "<appName> is locked" in English. */
  lockTitle?: string;
  /** The sentence on the signed-out screen. Default: the `kit.idle.sessionEnded` message, "Your session ended. Sign in again to carry on." in English. */
  signedOutMessage?: ReactNode;
  /** "Sign in again" on the signed-out screen. Default: reload the page, which the host's sign-in takes over. */
  onSignIn?: () => void;
}

/** What the page held when it was covered, put back on uncovering. */
interface Kept {
  /** The person's generation then: another person's page is not put back as it was. */
  generation: number;
  /** Modal dialogs that were open. */
  modals: HTMLDialogElement[];
  /** Scrolled elements and their positions. */
  scrolls: [Element, number, number][];
  /** The window's scroll position. */
  window: [number, number];
  /** What had focus. */
  focus: HTMLElement | null;
}

/** Whether `dialog` is open as a modal (`:modal`, or `open` where the selector is unknown). */
function isModal(dialog: HTMLDialogElement): boolean {
  try {
    return dialog.matches(":modal");
  } catch {
    return dialog.open;
  }
}

/** Records what removing `stage` will lose. */
function keep(stage: HTMLElement, generation: number): Kept {
  const scrolls: Kept["scrolls"] = [];
  for (const element of stage.querySelectorAll("*")) {
    if (element.scrollTop !== 0 || element.scrollLeft !== 0)
      scrolls.push([element, element.scrollTop, element.scrollLeft]);
  }
  const active = document.activeElement;
  return {
    generation,
    modals: [...stage.querySelectorAll("dialog")].filter(isModal),
    scrolls,
    window: [window.scrollX, window.scrollY],
    focus:
      active instanceof HTMLElement && stage.contains(active) ? active : null,
  };
}

/** Puts back what {@link keep} recorded, in the stage that is back in the page. */
function putBack(kept: Kept): void {
  for (const dialog of kept.modals) {
    if (!dialog.isConnected || !dialog.open) continue;
    dialog.removeAttribute("open");
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }
  for (const [element, top, left] of kept.scrolls) {
    if (!element.isConnected) continue;
    element.scrollTop = top;
    element.scrollLeft = left;
  }
  window.scrollTo(kept.window[0], kept.window[1]);
  if (kept.focus?.isConnected) kept.focus.focus({ preventScroll: true });
}

/** Props of {@link Stage}. */
interface StageProps {
  /** Whether the page is out of the document. */
  covered: boolean;
  /** The person's generation: a new one remounts the UI. */
  generation: number;
  /** The UI, or nothing before the first answer. */
  children: ReactNode;
}

/**
 * The UI's stage: in a host element of its own, so React never inserts a
 * sibling next to it while it is out of the document.
 */
function Stage({ covered, generation, children }: StageProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const kept = useRef<Kept | null>(null);
  const generationRef = useRef(generation);
  generationRef.current = generation;

  useLayoutEffect(() => {
    const host = hostRef.current;
    const stage = stageRef.current;
    if (!host || !stage) return;
    if (covered && stage.parentNode === host) {
      kept.current = keep(stage, generationRef.current);
      stage.remove();
    } else if (!covered && stage.parentNode !== host) {
      host.append(stage);
      const was = kept.current;
      kept.current = null;
      if (was !== null && was.generation === generationRef.current)
        putBack(was);
    }
  }, [covered]);

  return (
    <div
      ref={hostRef}
      className="idle-host"
    >
      <div
        ref={stageRef}
        className="idle-stage"
        data-testid="idle-stage"
      >
        <Fragment key={generation}>{children}</Fragment>
      </div>
    </div>
  );
}

/**
 * Takes a host's element (`stage`) out of the document while `out`, and puts
 * it back where it was (before a comment left in its place), with what
 * {@link keep} recorded, when `out` ends or the guard unmounts. Nothing
 * when `stage` is `undefined`.
 */
function useHostStage(
  stage: HTMLElement | undefined,
  out: boolean,
  generation: number,
): void {
  const kept = useRef<Kept | null>(null);
  const marker = useRef<Comment | null>(null);
  const generationRef = useRef(generation);
  generationRef.current = generation;

  useLayoutEffect(() => {
    if (stage === undefined) return;
    if (out && marker.current === null && stage.parentNode !== null) {
      kept.current = keep(stage, generationRef.current);
      const place = stage.ownerDocument.createComment("bun-ui idle stage");
      stage.before(place);
      marker.current = place;
      stage.remove();
    } else if (!out) {
      putStageBack(stage, marker, kept, generationRef.current, true);
    }
  }, [stage, out]);

  // Unmounted (the host's `unmount()`): the host's page is never left out.
  useLayoutEffect(() => {
    if (stage === undefined) return;
    return () => putStageBack(stage, marker, kept, 0, false);
  }, [stage]);
}

/**
 * Puts a host's stage back in the place `marker` holds (at the end of the
 * body when that place left the document), and with `restore` what
 * {@link keep} recorded, for the same person. Nothing when it is not out.
 */
function putStageBack(
  stage: HTMLElement,
  marker: { current: Comment | null },
  kept: { current: Kept | null },
  generation: number,
  restore: boolean,
): void {
  const place = marker.current;
  if (place === null) return;
  marker.current = null;
  if (place.isConnected) place.replaceWith(stage);
  else stage.ownerDocument.body.append(stage);
  const was = kept.current;
  kept.current = null;
  if (restore && was !== null && was.generation === generation) putBack(was);
}

/** What the overlay shows. */
type OverlayKind = "checking" | "locked" | "signedOut";

/** The overlay for a snapshot, or `null` when the page shows. */
function overlayOf(snapshot: IdleSnapshot): OverlayKind | null {
  switch (snapshot.phase) {
    case "checking":
    case "covered":
      return "checking";
    case "locked":
      return "locked";
    case "signedOut":
      return "signedOut";
    default:
      return null;
  }
}

/** Whether the person asked for less motion. */
function reducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Keeps the last overlay mounted while it fades out, then unmounts it.
 * Returns what to show and whether it is leaving.
 */
function usePresence(kind: OverlayKind | null): {
  shown: OverlayKind | null;
  leaving: boolean;
} {
  const [shown, setShown] = useState(kind);
  if (kind !== null && kind !== shown) setShown(kind);
  const leaving = kind === null && shown !== null;
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(
      () => setShown(null),
      reducedMotion() ? 0 : IDLE_FADE_MS,
    );
    return () => clearTimeout(timer);
  }, [leaving]);
  return { shown, leaving };
}

/** Props of {@link IdleStatus}. */
interface IdleStatusProps {
  /** The title. */
  title: string;
  /** The sentence under it. */
  children: ReactNode;
  /** Whether it is the page's main content. */
  ownsPage: boolean;
  /** For tests. */
  testId: string;
}

/** A covered page's plain screen: checking, or signed out. */
function IdleStatus({ title, children, ownsPage, testId }: IdleStatusProps) {
  const body = (
    <div className="idle-card">
      <h1 className="screen-title idle-card-title">{title}</h1>
      {children}
    </div>
  );
  return ownsPage ? (
    <main
      className="idle-screen"
      data-testid={testId}
    >
      {body}
    </main>
  ) : (
    <section
      className="idle-screen"
      aria-label={title}
      data-testid={testId}
    >
      {body}
    </section>
  );
}

/** The guard. */
export function IdleGuard({
  tracker,
  children,
  stage,
  placeScreens,
  appName: givenAppName,
  brand,
  who,
  ownsPage = true,
  hideQuery = false,
  coveredTitle,
  warningTitle,
  lockTitle,
  signedOutMessage,
  onSignIn,
}: IdleGuardProps) {
  const t = useText(IDLE_TEXT);
  const appName = givenAppName ?? t("thisPage");
  const snapshot = useSyncExternalStore(
    tracker.subscribe,
    tracker.getSnapshot,
    tracker.getSnapshot,
  );
  useEffect(() => {
    tracker.start();
    return () => tracker.stop();
  }, [tracker]);

  const covered = isIdleCovered(snapshot);
  // The UI renders from the first answer that shows it on, and stays
  // rendered (kept while covered); a page loaded locked renders nothing.
  const shows = snapshot.phase !== "checking" && !covered;
  const [ready, setReady] = useState(shows);
  if (!ready && shows) setReady(true);
  // A host's page is out until the first answer shows it, as `children`
  // are not rendered until then.
  useHostStage(stage, covered || !ready, snapshot.generation);

  // The tab's title and the address bar's query while covered.
  const generationRef = useRef(snapshot.generation);
  generationRef.current = snapshot.generation;
  const title =
    snapshot.phase === "signedOut"
      ? t("signedOutTabTitle")
      : (coveredTitle ?? t("coveredTitle", { app: appName }));
  useLayoutEffect(() => {
    if (!covered) return;
    const before = document.title;
    const query = `${window.location.search}${window.location.hash}`;
    const generation = generationRef.current;
    if (hideQuery && query !== "")
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname,
      );
    return () => {
      document.title = before;
      if (
        hideQuery &&
        query !== "" &&
        generation === generationRef.current &&
        window.location.search === "" &&
        window.location.hash === ""
      )
        window.history.replaceState(
          window.history.state,
          "",
          `${window.location.pathname}${query}`,
        );
    };
  }, [covered, hideQuery]);
  useLayoutEffect(() => {
    if (covered) document.title = title;
  }, [covered, title]);

  const { shown, leaving } = usePresence(overlayOf(snapshot));
  // Whether the checking screen is the page's first ("Opening …"), kept as
  // it was while it fades out: the first answer sets `ready` in the render
  // the fade starts, which would retitle it "Checking your session".
  const [opening, setOpening] = useState(!ready);
  if (!leaving && opening === ready) setOpening(!ready);

  let overlay: ReactNode = null;
  if (shown === "locked") {
    overlay = (
      <IdleLock
        appName={appName}
        brand={brand}
        title={lockTitle}
        who={who}
        unlockWith={snapshot.unlockWith}
        attemptsLeft={snapshot.attemptsLeft}
        unlocking={snapshot.pending === "unlock"}
        unreachable={snapshot.unreachable}
        signingOut={snapshot.pending === "end"}
        ownsPage={ownsPage && !leaving}
        onUnlock={tracker.unlock}
        onSignOut={tracker.signOut}
      />
    );
  } else if (shown === "signedOut") {
    overlay = (
      <IdleStatus
        title={t("signedOutHeading")}
        ownsPage={ownsPage && !leaving}
        testId="idle-signed-out"
      >
        {snapshot.signedOutDone ? (
          <>
            <p className="idle-card-text">
              {signedOutMessage ?? t("sessionEnded")}
            </p>
            <div className="idle-lock-actions">
              <Button
                variant="primary"
                onClick={onSignIn ?? (() => window.location.reload())}
              >
                {t("signInAgain")}
              </Button>
            </div>
          </>
        ) : snapshot.unreachable ? (
          <p
            className="idle-problem"
            role="status"
          >
            {t("retrying")}
          </p>
        ) : (
          <Spinner
            label={t("signingYouOut")}
            showLabel
          />
        )}
      </IdleStatus>
    );
  } else if (shown === "checking") {
    overlay = (
      <IdleStatus
        title={opening ? t("opening", { app: appName }) : t("checkingTitle")}
        ownsPage={ownsPage && !leaving}
        testId="idle-checking"
      >
        {snapshot.unreachable ? (
          <p
            className="idle-problem"
            role="status"
          >
            {t("retrying")}
          </p>
        ) : (
          <Spinner
            label={t("checking")}
            showLabel
          />
        )}
      </IdleStatus>
    );
  }

  // The popup and the covering screens, beside the UI or in the host's portal.
  const screens = (
    <>
      {overlay !== null && (
        <div
          className="idle-overlay"
          data-leaving={leaving || undefined}
          data-owns-page={ownsPage || undefined}
          aria-hidden={leaving || undefined}
        >
          {overlay}
        </div>
      )}
      <IdleWarning
        open={snapshot.phase === "warning"}
        secondsLeft={snapshot.secondsLeft}
        onExpire={snapshot.onExpire}
        unreachable={snapshot.unreachable}
        confirming={snapshot.pending === "confirm"}
        signingOut={snapshot.pending === "end"}
        onStay={tracker.confirm}
        onSignOut={tracker.signOut}
        title={warningTitle ?? t("warningTitle", { app: appName })}
      />
    </>
  );

  return (
    <IdleContext value={tracker}>
      <div
        className="idle-guard"
        data-covered={covered || undefined}
      >
        {stage === undefined && (
          <Stage
            covered={covered}
            generation={snapshot.generation}
          >
            {ready ? children : null}
          </Stage>
        )}
        {placeScreens === undefined ? screens : placeScreens(screens)}
      </div>
    </IdleContext>
  );
}
