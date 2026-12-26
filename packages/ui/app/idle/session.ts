/**
 * What `@bunnery/ui/idle/mount` and `/idle/embed` share, below React: the
 * options checked, the calls over the control plane's session routes sent
 * through the host's transport, the tracker (with "Sign out" remembered,
 * so the signed-out screen does not blame inactivity), whether the host's
 * page is out of the document, and the scoped root the screens render into.
 * No stylesheet and nothing run at load.
 */
import type { UiIdleText } from "../../lib/kit/browser/idleText.ts";
import type { UiI18nConfig } from "../../lib/kit/browser/i18n/types.ts";
import type { UiBrand } from "../../lib/kit/browser/shared.ts";
import type { ResolvedUiBrand } from "../../lib/kit/browser/brand.ts";
import { resolveMountBrand } from "../../lib/kit/browser/brand.ts";
import type { MountOptions, MountTheme } from "../../lib/kit/browser/mount.ts";
import type { ControlPlaneSessionCalls } from "../kit/idle/sessionCalls";
import type { IdleTracker } from "../kit/idle/tracker";
import {
  idleTextDeprecation,
  resolveIdleText,
} from "../../lib/kit/browser/idleText.ts";
import {
  requireMountCsrfHeader,
  resolveMountTheme,
} from "../../lib/kit/browser/mount.ts";
import {
  MOUNT_REM_PROPERTY,
  MOUNT_ROOT_ATTRIBUTE,
} from "../../lib/kit/scopeCss.ts";
import { isIdleCovered } from "../kit/idle/context";
import {
  controlPlaneSessionCalls,
  DEFAULT_SESSION_CSRF_HEADER,
  idleChannelName,
} from "../kit/idle/sessionCalls";
import { createIdleTracker } from "../kit/idle/tracker";
import {
  checkTransport,
  mountFetch,
  mountLanguage,
  readerFontSize,
} from "../kit/mount";
import { LOCALE_LOADERS } from "./locales.gen";
import { applyTheme } from "../kit/theme";
import { followThemeColors, warnThemeContrast } from "../kit/themeColors";
import { resolveMountThemeInput } from "../../lib/kit/browser/themeColors.ts";

/** The name the screens' root carries (`data-bun-ui`), which `mount.css` is scoped to. */
export const IDLE_UI = "idle";

/** What reaching the control plane takes: its base, and the host's transport. */
export interface IdleTransportOptions {
  /** The control plane API's base URL. */
  apiBase: string;
  /** The header every `POST` carries; `false` is refused. */
  csrfHeader?: string | false;
  /** Headers added to every call, per call. */
  headers?: MountOptions["headers"];
  /** The calls' `credentials`. */
  credentials?: MountOptions["credentials"];
  /** What sends every call. */
  fetch?: MountOptions["fetch"];
  /** Encrypts every call. */
  encryptor?: MountOptions["encryptor"];
  /** Called once signing out finished. */
  onSignedOut?: () => void;
  /** Called when a different person signed in meanwhile. */
  onIdentityChange?: () => void;
  /** The screens' wording. */
  idleText?: UiIdleText;
  /** The app's brand. */
  brand?: UiBrand;
}

/** What both entries' language options are: every mount's. */
type IdleLanguageOptions = Pick<
  MountOptions,
  "locale" | "fallbackLocale" | "locales" | "messages" | "localeSource"
>;

/**
 * Checks what both entries take: `apiBase` a non-blank string, `fetch` and
 * `encryptor` usable, `csrfHeader` a header name, `brand` as every mount
 * checks it, the language options as every mount checks them, `idleText`
 * as `securityUi()` checks it (and never beside the same key in
 * `messages`), warning once that it is deprecated.
 *
 * @param who The function or component named in the error.
 * @returns `idleText`, `brand` and the language, checked.
 * @throws A `TypeError` naming `who` and the option.
 */
export function checkIdleOptions(
  who: string,
  options: IdleTransportOptions & { theme?: MountTheme } & IdleLanguageOptions,
): {
  idleText: UiIdleText;
  brand: ResolvedUiBrand | null;
  language: UiI18nConfig;
} {
  if (typeof options?.apiBase !== "string" || options.apiBase.trim() === "") {
    throw new TypeError(
      `${who} needs apiBase: the control plane API's base URL`,
    );
  }
  checkTransport(IDLE_UI, options);
  requireMountCsrfHeader(options.csrfHeader, who, DEFAULT_SESSION_CSRF_HEADER);
  const brand = resolveMountBrand(options.brand, who);
  resolveMountThemeInput(
    options.theme,
    (message) => new TypeError(`${who}: ${message}`),
  );
  const language = mountLanguage(
    who,
    options,
    LOCALE_LOADERS,
    () => import("../../lib/idle/english.gen.json"),
  );
  const idleText = resolveIdleText(
    options.idleText,
    (message) => new TypeError(`${who}: ${message}`),
    options.messages,
  );
  const deprecated = idleTextDeprecation(idleText);
  // eslint-disable-next-line no-console
  if (deprecated !== undefined) console.warn(`${who}: ${deprecated}`);
  return { idleText, brand, language };
}

/** The calls, the tracker and what they tell the host. */
export interface IdleSessionSetup {
  /** The calls over the control plane's session routes. */
  calls: ControlPlaneSessionCalls;
  /** The tracker, its `signOut` remembering that the person chose it. */
  tracker: IdleTracker;
  /** Whether the person chose to sign out. */
  byPerson: () => boolean;
  /** Whether the host's page is out of the document: until the first answer, and while covered. */
  isOut: () => boolean;
  /** Calls `listener` with {@link isOut} now and on each change; returns the unsubscribe. */
  watchOut: (listener: (out: boolean) => void) => () => void;
}

/** The calls and the tracker over `options`; nothing runs until the guard starts the tracker. */
export function createIdleSession(
  options: IdleTransportOptions,
): IdleSessionSetup {
  const calls = controlPlaneSessionCalls({
    apiBase: options.apiBase,
    fetch: mountFetch(options),
    csrfHeader: requireMountCsrfHeader(
      options.csrfHeader,
      IDLE_UI,
      DEFAULT_SESSION_CSRF_HEADER,
    ),
  });
  let byPerson = false;
  const inner = createIdleTracker(calls, {
    channel: idleChannelName(options.apiBase),
    onSignedOut: () => options.onSignedOut?.(),
    onIdentityChange: () => options.onIdentityChange?.(),
  });
  const tracker: IdleTracker = {
    ...inner,
    signOut: () => {
      byPerson = true;
      inner.signOut();
    },
  };
  // "checking" is only the start: the guard keeps the page out until the
  // first answer shows it.
  const isOut = () => {
    const snapshot = tracker.getSnapshot();
    return snapshot.phase === "checking" || isIdleCovered(snapshot);
  };
  return {
    calls,
    tracker,
    byPerson: () => byPerson,
    isOut,
    watchOut: (listener) => {
      let out = isOut();
      listener(out);
      return tracker.subscribe(() => {
        const now = isOut();
        if (now === out) return;
        out = now;
        listener(now);
      });
    },
  };
}

/** The screens' root: its element, and its scheme. */
export interface IdleRoot {
  /** The `<div data-bun-ui="idle">`. */
  element: HTMLElement;
  /** Applies a scheme (`"inherit"` reads `themeSource` again). */
  setTheme: (theme: MountTheme) => void;
  /** Closes its open dialogs and removes it. */
  remove: () => void;
}

/**
 * Appends the screens' root to `container`: scoped by `mount.css`, the
 * reader's font size as its `rem`, the scheme applied to it alone.
 */
export function createIdleRoot(
  container: Element,
  theme: MountTheme,
  themeSource: MountOptions["themeSource"],
  who: string,
): IdleRoot {
  const check = (value: MountTheme, label: string) =>
    resolveMountThemeInput(
      value,
      (message) => new TypeError(`${label}: ${message}`),
    ).colors;
  let colors = check(theme, who);
  const element = container.ownerDocument.createElement("div");
  element.setAttribute(MOUNT_ROOT_ATTRIBUTE, IDLE_UI);
  container.append(element);
  const rem = readerFontSize(element);
  if (rem !== undefined)
    element.style.setProperty(MOUNT_REM_PROPERTY, `${rem}px`);
  let current = theme;
  const apply = () =>
    applyTheme(resolveMountTheme(current, themeSource), element);
  apply();
  void warnThemeContrast(colors, who);
  let stopColors = followThemeColors(element, colors);
  return {
    element,
    setTheme: (next) => {
      const nextColors = check(next, "setTheme");
      current = next;
      apply();
      if (JSON.stringify(nextColors) !== JSON.stringify(colors)) {
        void warnThemeContrast(nextColors, "setTheme");
      }
      colors = nextColors;
      // Again even with the same colours: the scheme may have changed.
      stopColors();
      stopColors = followThemeColors(element, colors);
    },
    remove: () => {
      stopColors();
      for (const dialog of element.querySelectorAll("dialog")) {
        if (dialog.open) dialog.close();
      }
      element.remove();
    },
  };
}
