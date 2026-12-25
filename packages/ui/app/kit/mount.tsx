/**
 * What every UI's mount function shares (embedding.md §2, §5 to §8): the
 * mount root, the reader's `rem`, the theme and layout on the root, the
 * history a host may own, the host's headers and credentials on every
 * request, `onUnauthorized`, and a teardown that leaves nothing behind.
 * Each UI's `app/<ui>/mount.tsx` binds it to its app. Nothing runs at load.
 */
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";
import type {
  MountedUi,
  MountElement,
  MountOptions,
  MountTheme,
} from "../../lib/kit/browser/mount.ts";
import type { UnauthorizedRedirect } from "./unauthorized";
import type { RouterHistory } from "./routing";
import type { LocaleLoaders } from "./i18n/context";
import type { UiI18nConfig } from "../../lib/kit/browser/i18n/types.ts";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import {
  DEFAULT_MOUNT_SHELL,
  resolveMountLayout,
  resolveMountTheme,
} from "../../lib/kit/browser/mount.ts";
import type { UiLayout } from "../../lib/kit/browser/shared.ts";
import { DEFAULT_UI_LAYOUT } from "../../lib/kit/browser/shared.ts";
import { DEFAULT_UNAUTHORIZED_STATUSES } from "../../lib/kit/browser/unauthorized.ts";
import { canonicalLocale } from "../../lib/kit/browser/i18n/locale.ts";
import type { UiThemeOverrides } from "../../lib/kit/browser/themeColors.ts";
import { resolveMountThemeInput } from "../../lib/kit/browser/themeColors.ts";
import {
  MOUNT_REM_PROPERTY,
  MOUNT_ROOT_ATTRIBUTE,
} from "../../lib/kit/scopeCss.ts";
import { UiRootContext } from "./frame";
import { createLocaleController } from "./i18n/context";
import { mountI18nConfig } from "./i18n/options";
import { I18nProvider } from "./i18n/provider";
import { applyLayout } from "./layout";
import { normalizeBasePath } from "./routing";
import { applyTheme } from "./theme";
import { followThemeColors, warnThemeContrast } from "./themeColors";
import { createUnauthorizedCallback } from "./unauthorized";

/** A `fetch` as the UIs' API clients take it. */
export type MountFetch = (
  input: string,
  init: RequestInit,
) => Promise<Response>;

/** A {@link RouterHistory} a mount drives from outside React too. */
export interface MountHistory extends RouterHistory {
  /** Shows `url` (a full path): the host's `navigate()`. In the page's history it is a new entry; with `onNavigate`, the host already moved. */
  show: (url: string) => void;
  /** Drops every listener. */
  dispose: () => void;
}

/**
 * The history of a mounted UI. Without `onNavigate` it is the page's own
 * (`pushState`, `popstate`). With it, the UI keeps the URL it shows itself,
 * starting from `initialUrl` (an embed's `location`), else the page's, hands every navigation to `onNavigate` (but one
 * to where it already is) and follows only {@link MountHistory.show}, so the
 * host's router owns history.
 */
export function createMountHistory(
  onNavigate?: MountOptions["onNavigate"],
  initialUrl?: string,
): MountHistory {
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of [...listeners]) listener();
  };
  /** A full path's path and query. */
  const parse = (url: string) => {
    const parsed = new URL(url, window.location.href);
    return { pathname: parsed.pathname, search: parsed.search };
  };
  let current =
    initialUrl === undefined
      ? { pathname: window.location.pathname, search: window.location.search }
      : parse(initialUrl);
  if (onNavigate === undefined) {
    return {
      read: () => ({
        pathname: window.location.pathname,
        search: window.location.search,
      }),
      go: (url, replace) => {
        if (replace) window.history.replaceState(null, "", url);
        else window.history.pushState(null, "", url);
      },
      listen: (onChange) => {
        listeners.add(onChange);
        window.addEventListener("popstate", onChange);
        return () => {
          listeners.delete(onChange);
          window.removeEventListener("popstate", onChange);
        };
      },
      show: (url) => {
        window.history.pushState(null, "", url);
        notify();
      },
      dispose: () => listeners.clear(),
    };
  }
  return {
    read: () => current,
    go: (url, replace) => {
      const next = parse(url);
      // Already there (a redirect run twice under StrictMode): nothing to hand on.
      if (
        next.pathname === current.pathname &&
        next.search === current.search
      ) {
        return;
      }
      current = next;
      onNavigate(url, { replace });
    },
    listen: (onChange) => {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
    show: (url) => {
      current = parse(url);
      notify();
    },
    dispose: () => listeners.clear(),
  };
}

/**
 * Whether the history already shows `location`: a location without a
 * query is compared by its path alone, so a query the UI put in the URL (a
 * filter) stays when a host's router reports only the path.
 */
export function showsLocation(
  read: { pathname: string; search: string },
  location: string,
): boolean {
  const parsed = new URL(location, window.location.href);
  return (
    parsed.pathname === read.pathname &&
    (!location.includes("?") || parsed.search === read.search)
  );
}

/**
 * A mount option that must be a non-empty string, or a `TypeError` naming
 * the mount function and the option.
 */
export function requireString(
  options: unknown,
  key: string,
  fn: string,
): string {
  if (typeof options !== "object" || options === null) {
    throw new TypeError(`${fn} needs an options object`);
  }
  const value = (options as Record<string, unknown>)[key];
  if (typeof value !== "string" || value === "") {
    throw new TypeError(`${fn} needs ${key}, a non-empty string`);
  }
  return value;
}

/**
 * The `layout` a UI's config carries when mounted: the root's own layout is
 * the kit's (`mountUi`); the config's is what an embedded docs screen is
 * told, which takes a width, not `"none"`.
 */
export function configLayout(options: MountOptions): UiLayout {
  const layout = resolveMountLayout(options.layout);
  return {
    align: layout.align,
    scope: layout.scope,
    maxWidth:
      layout.maxWidth === "none" ? DEFAULT_UI_LAYOUT.maxWidth : layout.maxWidth,
    density: layout.density,
  };
}

/** The full path of an app path under `basePath`, as the router's `href` builds it. */
export function hrefUnder(basePath: string, to: string): string {
  const base = normalizeBasePath(basePath);
  const target = to.startsWith("/") ? to : `/${to}`;
  if (base === "") return target;
  return target === "/" || target.startsWith("/?")
    ? `${base}${target.slice(1)}`
    : `${base}${target}`;
}

/** What sends an encrypted request: `encryptedFetch()`, as the encryptor loads it. */
type EncryptedSend = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * The `RequestInit` of `request`, for a host's `fetch(url, init)`: what
 * `encryptedFetch()` sends is a `Request`, and the host's `fetch` takes the
 * shape the UI's clients send in. Its body is the encrypted bytes.
 */
async function initOf(request: Request): Promise<RequestInit> {
  const init: RequestInit = {
    method: request.method,
    headers: Object.fromEntries(request.headers.entries()),
    signal: request.signal,
  };
  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = new Uint8Array(await request.arrayBuffer());
  }
  // What encryptedFetch() keeps from the UI's request (a DOM without them reports none).
  for (const name of [
    "credentials",
    "redirect",
    "referrer",
    "referrerPolicy",
    "cache",
    "mode",
  ] as const) {
    const value = request[name];
    if (typeof value === "string" && value !== "")
      Object.assign(init, { [name]: value });
  }
  return init;
}

/**
 * The `fetch` a mounted UI's clients send through: the host's `headers()`,
 * called per request, under the client's own (which win: `Accept`, the
 * CSRF header), and the host's `credentials` when it set them. It sends
 * through the host's `fetch`, else the global one looked up per call; with
 * an `encryptor`, through `encryptedFetch()`, which the encryptor loads at
 * the first request (again at the next, when that load failed), sending the
 * encrypted request through the host's `fetch` when there is one.
 */
export function mountFetch(
  options: Pick<
    MountOptions,
    "headers" | "credentials" | "fetch" | "encryptor"
  >,
): MountFetch {
  const hostFetch = options.fetch;
  const plain: MountFetch =
    hostFetch ?? ((input, init) => globalThis.fetch(input, init));
  const { encryptor } = options;
  let loading: Promise<EncryptedSend> | undefined;
  const send: MountFetch =
    encryptor === undefined
      ? plain
      : async (input, init) => {
          loading ??= encryptor["~fetch"](
            hostFetch === undefined
              ? undefined
              : {
                  fetch: async (request) =>
                    hostFetch(request.url, await initOf(request)),
                },
          ).catch((error: unknown) => {
            loading = undefined;
            throw error;
          });
          return (await loading)(input, init);
        };
  return (input, init) => {
    const headers = new Headers(options.headers?.());
    new Headers(init.headers).forEach((value, name) => {
      headers.set(name, value);
    });
    return send(input, {
      ...init,
      // A plain object, as the clients send theirs (names lower-cased).
      headers: Object.fromEntries(headers.entries()),
      ...(options.credentials === undefined
        ? {}
        : { credentials: options.credentials }),
    });
  };
}

/**
 * Checks the options that change how requests are sent: `fetch` a function,
 * and `encryptor` one that can encrypt a whole request.
 *
 * @throws A `TypeError` naming the UI and the option.
 */
export function checkTransport(
  ui: string,
  options: Pick<MountOptions, "fetch" | "encryptor">,
): void {
  if (options.fetch !== undefined && typeof options.fetch !== "function") {
    throw new TypeError(`mounting the ${ui} UI: fetch must be a function`);
  }
  const { encryptor } = options as { encryptor?: unknown };
  if (
    encryptor !== undefined &&
    typeof (encryptor as { "~fetch"?: unknown } | null)?.["~fetch"] !==
      "function"
  ) {
    throw new TypeError(
      `mounting the ${ui} UI: encryptor must be what createEncryptor() of @bunnery/encryption returns, of the same version as @bunnery/ui or later`,
    );
  }
}

/**
 * The reader's default font size, in CSS pixels, read from a probe at
 * `font-size: medium` inside `root`; `undefined` when the browser reports no
 * pixel size (a DOM without layout).
 */
export function readerFontSize(root: HTMLElement): number | undefined {
  const probe = root.ownerDocument.createElement("span");
  probe.style.fontSize = "medium";
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  root.append(probe);
  const size = Number.parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  return Number.isFinite(size) && size > 0 ? size : undefined;
}

/** What a UI's mount function hands the kit. */
export interface MountSetup {
  /** The UI's name: the root's `data-bun-ui`. */
  ui: string;
  /** The host's element; the root is created inside it. */
  element: MountElement;
  /** The UI's `basePath`. */
  basePath: string;
  /** The kit's options, as the host passed them. */
  options: MountOptions;
  /** The UI's built-in translations, a chunk per locale. Default: none (English only). */
  locales?: LocaleLoaders;
  /** The statuses `onUnauthorized` is called for (the UI's `unauthorized.statuses`). Default `[401]`. */
  unauthorizedStatuses?: readonly number[];
  /** Builds the app once the root, history, `fetch` and `unauthorized` exist; `dispose` runs after React unmounts. */
  render: (context: MountRenderContext) => {
    /** The tree to render. */
    node: ReactNode;
    /** Closes what the UI opened outside React (its query cache). */
    dispose?: () => void;
  };
}

/** What a UI's app is built from, inside a mount. */
export interface MountRenderContext {
  /** The mount root, `<div data-bun-ui="<ui>">` inside the host's element. */
  root: HTMLElement;
  /** The router's history. */
  history: MountHistory;
  /** The `fetch` the UI's clients send through: the host's `headers`, `credentials`, `fetch` and `encryptor` applied. */
  fetch: MountFetch;
  /** The host's `encryptor`, for what the UI opens besides requests (a live socket); `undefined` without one. */
  encryptor: MountOptions["encryptor"];
  /** What an authorization failure does when the host passed `onUnauthorized`; `undefined` for the UI's own rule. */
  unauthorized: UnauthorizedRedirect | undefined;
  /** The shell to draw: the host's, else {@link DEFAULT_MOUNT_SHELL}. */
  shell: NonNullable<MountOptions["shell"]>;
}

/** What {@link prepareMountRoot} returns: the root's theme, for the mount and the embed. */
export interface MountRootTheme {
  /**
   * Applies `theme` to the root again, its colours included; a bad one
   * throws a `TypeError` starting with `what` and changes nothing.
   */
  set: (theme: MountTheme, what: string) => void;
  /** Stops following the scheme and removes the colours from the root. */
  stop: () => void;
}

/**
 * Prepares a UI's root element as a mount does, for the mount and the
 * host-React embed alike: the reader's `rem`, the theme (its colours
 * included) and the layout. Returns what applies a theme to it again (a
 * mount's `setTheme`, an embed's `theme` prop) and what removes the colours.
 *
 * @throws A `TypeError` starting with `label`, for a bad `theme`.
 */
export function prepareMountRoot(
  root: HTMLElement,
  options: Pick<MountOptions, "theme" | "themeSource" | "layout">,
  label: string,
): MountRootTheme {
  const rem = readerFontSize(root);
  if (rem !== undefined) {
    root.style.setProperty(MOUNT_REM_PROPERTY, `${rem}px`);
  }
  const apply = (theme: MountTheme) =>
    applyTheme(resolveMountTheme(theme, options.themeSource), root);
  // The colours of the theme's object form, as inline custom properties on
  // the root, followed while the scheme changes; `undefined` without them.
  let colors: UiThemeOverrides | undefined;
  let stopColors = (): void => {};
  const set = (theme: MountTheme, what: string): void => {
    const next = resolveMountThemeInput(
      theme,
      (message) => new TypeError(`${what}: ${message}`),
    ).colors;
    apply(theme);
    if (JSON.stringify(next) !== JSON.stringify(colors)) {
      void warnThemeContrast(next, what);
    }
    colors = next;
    // Again even with the same colours: the scheme may have changed, and
    // the observer would only see it after this call returns.
    stopColors();
    stopColors = followThemeColors(root, colors);
  };
  set(options.theme ?? "inherit", label);
  applyLayout(resolveMountLayout(options.layout), root);
  return {
    set,
    stop: () => {
      stopColors();
      stopColors = () => {};
    },
  };
}

/**
 * What a UI's app is built from, for the mount and the host-React embed
 * alike, except the root: the history (a host's `onNavigate`, first showing
 * `initialUrl`), the `fetch` with the host's transport, `onUnauthorized`
 * and the shell. Checks the transport options first.
 *
 * @throws A `TypeError` naming the UI, for a bad `fetch` or `encryptor`.
 */
export function mountContext(
  setup: Pick<
    MountSetup,
    "ui" | "basePath" | "options" | "unauthorizedStatuses"
  >,
  initialUrl?: string,
): Omit<MountRenderContext, "root"> {
  const { ui, basePath, options } = setup;
  checkTransport(ui, options);
  const history = createMountHistory(options.onNavigate, initialUrl);
  const unauthorized =
    options.onUnauthorized === undefined
      ? undefined
      : createUnauthorizedCallback(
          setup.unauthorizedStatuses ?? DEFAULT_UNAUTHORIZED_STATUSES,
          basePath,
          options.onUnauthorized,
        );
  return {
    history,
    fetch: mountFetch(options),
    encryptor: options.encryptor,
    unauthorized,
    shell: options.shell ?? DEFAULT_MOUNT_SHELL,
  };
}

/**
 * A UI's language settings, for the mount and the host-React embed alike:
 * the host's `locale`, `fallbackLocale`, `locales` and `messages`, checked
 * against the UI's built-in translations, and its `localeSource`.
 *
 * @throws A `TypeError` starting with `label`, for an option of the wrong shape.
 */
export function mountLanguage(
  label: string,
  options: MountOptions,
  locales: LocaleLoaders | undefined,
): UiI18nConfig {
  const language = mountI18nConfig(options, locales, label);
  if (
    options.localeSource !== undefined &&
    typeof options.localeSource !== "function"
  ) {
    throw new TypeError(`${label}: localeSource must be a function`);
  }
  return language;
}

/**
 * Throws unless `locale` is `"auto"` or a BCP 47 tag: what a mount's
 * `setLocale` and an embed's `locale` prop take after the first render.
 *
 * @throws A `TypeError` naming `label` and the value.
 */
export function checkLocaleChange(label: string, locale: string): void {
  if (locale !== "auto" && canonicalLocale(locale) === undefined) {
    throw new TypeError(
      `${label}: ${JSON.stringify(locale)} is neither "auto" nor a BCP 47 language tag`,
    );
  }
}

/** Closes the open `<dialog>`s inside `root`, before React unmounts them. */
export function closeDialogs(root: Element): void {
  for (const dialog of root.querySelectorAll("dialog")) {
    if (dialog.open) dialog.close();
  }
}

/**
 * Mounts a UI (see the module's description): creates its root inside
 * `element`, applies the reader's `rem`, the theme and the layout to it,
 * renders the app, and returns the host's handle.
 *
 * @throws A `TypeError` when `element` is not an element.
 */
export function mountUi(setup: MountSetup): MountedUi {
  const { ui, element, basePath, options } = setup;
  if (!(element instanceof Element)) {
    throw new TypeError(`mounting the ${ui} UI needs an element to mount into`);
  }
  checkTransport(ui, options);
  const label = `mounting the ${ui} UI`;
  const language = mountLanguage(label, options, setup.locales);
  // Checked before the root is made, so a bad theme mounts nothing.
  resolveMountThemeInput(options.theme, (message) => {
    return new TypeError(`${label}: ${message}`);
  });
  const localeController = createLocaleController();
  const root = element.ownerDocument.createElement("div");
  root.setAttribute(MOUNT_ROOT_ATTRIBUTE, ui);
  element.append(root);
  const rootTheme = prepareMountRoot(root, options, label);

  const context = mountContext(setup);
  const { history } = context;
  const { node, dispose } = setup.render({ root, ...context });
  const reactRoot: Root = createRoot(root);
  reactRoot.render(
    <StrictMode>
      <UiRootContext value={root}>
        <I18nProvider
          config={language}
          builtIn={setup.locales}
          localeSource={options.localeSource}
          controller={localeController}
        >
          {node}
        </I18nProvider>
      </UiRootContext>
    </StrictMode>,
  );

  let mounted = true;
  return {
    navigate: (path) => {
      if (mounted) history.show(hrefUnder(basePath, path));
    },
    setTheme: (next) => {
      if (mounted) rootTheme.set(next, "setTheme");
      else resolveMountThemeInput(next, (m) => new TypeError(`setTheme: ${m}`));
    },
    setLocale: (next) => {
      checkLocaleChange("setLocale", next);
      if (mounted) localeController.set(next);
    },
    unmount: () => {
      if (!mounted) return;
      mounted = false;
      closeDialogs(root);
      reactRoot.unmount();
      dispose?.();
      history.dispose();
      rootTheme.stop();
      root.remove();
    },
  };
}
