/**
 * The idle timeout's React tree, shared by `@bunnery/ui/idle/mount` and
 * `/idle/embed`: the kit's {@link IdleGuard} worded as the host asked
 * (`idleText`, filled in as the security UI fills it), over either the
 * host's own element (`stage`, the mount) or the host's own React children
 * (the embed, its screens in a `portal`).
 */
import type { ReactNode } from "react";
import type { UiIdleText } from "../../lib/kit/browser/idleText.ts";
import type { ResolvedUiBrand } from "../../lib/kit/browser/brand.ts";
import type { IdleSessionSetup } from "./session";
import { useCallback, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { fillIdleText } from "../kit/idle/format";
import { useText } from "../kit/i18n/context";
import { IDLE_TEXT } from "../kit/idle/text";
import { useIdleWords } from "../kit/idle/words";
import { IdleGuard } from "../kit/idle/IdleGuard";

/** The wording and screens' options both entries take. */
export interface IdleScreenOptions {
  /** The app's name in the screens. Default: the brand's name, else `"This page"`. */
  appName?: string;
  /** The app's brand, checked: its logo on the lock screen, its name the default `appName`. */
  brand?: ResolvedUiBrand | null;
  /** Who is signed in, on the lock screen. */
  who?: string;
  /** Hide the address bar's query and hash while covered. Default `false`. */
  hideQuery?: boolean;
  /** "Sign in again". Default: reload the page. */
  onSignIn?: () => void;
}

/** Props of {@link IdleMount}. */
export interface IdleMountProps extends IdleScreenOptions {
  /** The calls and the tracker. */
  session: IdleSessionSetup;
  /** The wording, checked. */
  idleText: UiIdleText;
  /** The host's element to take out of the document (the mount). */
  stage?: HTMLElement;
  /** Where the screens render (the embed's scoped root). */
  portal?: Element;
  /** The host's React app (the embed). */
  children?: ReactNode;
}

/** The guard, worded as the host asked. */
export function IdleMount({
  session,
  idleText,
  stage,
  portal,
  children,
  ...options
}: IdleMountProps) {
  const { tracker, calls, byPerson } = session;
  const placeScreens = useCallback(
    (screens: ReactNode) =>
      portal === undefined ? screens : createPortal(screens, portal),
    [portal],
  );
  // Re-rendered on each phase: the signed-out sentence reads the timeout
  // the answers showed.
  useSyncExternalStore(
    tracker.subscribe,
    () => tracker.getSnapshot().phase,
    () => "checking" as const,
  );
  const t = useText(IDLE_TEXT);
  const words = useIdleWords();
  const [givenName] = useState(options.appName ?? options.brand?.name);
  const appName = givenName ?? t("thisPage");
  const timeoutMs = calls.timeoutMs();
  const fill = (template: string) =>
    fillIdleText(template, {
      app: appName,
      duration: timeoutMs === null ? t("aWhile") : words.duration(timeoutMs),
    });
  const signedOutMessage = byPerson()
    ? t("signedOutByPerson")
    : idleText.signedOut !== undefined
      ? fill(idleText.signedOut)
      : timeoutMs === null
        ? t("signedOutNoActivity", { app: appName })
        : t("signedOut", { duration: words.duration(timeoutMs), app: appName });
  return (
    <IdleGuard
      tracker={tracker}
      appName={appName}
      brand={options.brand ?? null}
      who={options.who}
      hideQuery={options.hideQuery ?? false}
      signedOutMessage={signedOutMessage}
      {...(stage === undefined ? {} : { stage })}
      {...(portal === undefined ? {} : { placeScreens })}
      {...(options.onSignIn === undefined
        ? {}
        : { onSignIn: options.onSignIn })}
      {...(idleText.coveredTitle === undefined
        ? {}
        : { coveredTitle: fill(idleText.coveredTitle) })}
      {...(idleText.warningTitle === undefined
        ? {}
        : { warningTitle: fill(idleText.warningTitle) })}
      {...(idleText.lockTitle === undefined
        ? {}
        : { lockTitle: fill(idleText.lockTitle) })}
    >
      {children}
    </IdleGuard>
  );
}
