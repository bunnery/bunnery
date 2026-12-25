/**
 * The security UI's mount (embedding.md §2) and host-React embed
 * (`./embed.tsx`, bunnery/bunnery#1225): its config made from a host's
 * {@link SecurityMountOptions}, and one app tree ({@link securityAppRender})
 * that the kit's `mountUi` renders for the mount and its `EmbeddedUi` for
 * the embed, so the two cannot drift. `mount.tsx` is the mount's entry;
 * tests call {@link mountSecurityApp} for its internals.
 */
import type { QueryClient } from "@tanstack/react-query";
import type { MountSetup } from "../kit/mount";
import type {
  SecurityIdleText,
  SecurityUiConfig,
} from "../../lib/security/browser/config.ts";
import type { SecurityMountOptions } from "../../lib/security/mount.ts";
import type { MountedUi, MountElement } from "../../lib/kit/browser/mount.ts";
import type { SecurityUiSectionId } from "../../lib/security/browser/sections";
import type { LiveOptions } from "./live/context";
import { DEFAULT_SECURITY_CSRF_HEADER } from "@bunnery/security/control/contract";
import {
  requireMountCsrfHeader,
  resolveMountTheme,
} from "../../lib/kit/browser/mount.ts";
import { resolveMountUnauthorized } from "../../lib/kit/browser/unauthorizedCheck.ts";
import { resolveMountBrand } from "../../lib/kit/browser/brand.ts";
import { InsideBasePath } from "../kit/InsideBasePath";
import {
  idleTextDeprecation,
  resolveIdleText,
} from "../../lib/security/idleText";
import { configLayout, mountUi, requireString } from "../kit/mount";
import { SECURITY_SECTION_LABELS } from "./layout/sectionLabel";
import { LOCALE_LOADERS } from "./locales.gen";
import { normalizeBasePath } from "../kit/routing";
import { createSecurityClient } from "./api/client";
import { App } from "./App";
import { LiveOptionsContext } from "./live/context";
import { AppProviders } from "./providers";
import { createMountQueryClient } from "./mountQueryClient";
import { breakGlassStore } from "./session/breakGlass";
import { resolveSecuritySections } from "../../lib/security/browser/sections.ts";

/** What tests pass beside a host's options. */
export interface SecurityMountInternals {
  /** The live stream's options. Default: the app's. */
  live?: LiveOptions;
  /** Retry failed reads. Default `true`; tests pass `false`. */
  retry?: boolean;
  /** Hand the UI the host's client itself rather than a view of it: the negative control of the tests that show the view keeps to its own. */
  unfilteredHost?: boolean;
  /** Where the break-glass session is kept. Default `sessionStorage`. */
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
}

/** The session storage, when the browser lets the page have it. */
function sessionStore(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** The mount's `idleText`, checked as `securityUi()` checks it, with a `TypeError` naming `fn`. */
function idleTextOf(
  options: SecurityMountOptions,
  fn = "mountSecurityUi",
): SecurityIdleText {
  return resolveIdleText(
    options.idleText,
    (message) => new TypeError(`${fn}: ${message}`),
    options.messages,
  );
}

/** The mount's `sections`, checked as `securityUi()` checks them, with `fn` named in the error. */
function mountSections(options: SecurityMountOptions, fn = "mountSecurityUi") {
  return resolveSecuritySections(
    options.sections,
    (message) => new TypeError(`${fn}: ${message}`),
  );
}

/**
 * Checks a host's options before anything is mounted, as `fn` (the mount
 * function's or the embed component's name) in its `TypeError`s; returns
 * the normalized `basePath`.
 */
export function checkSecurityOptions(
  options: SecurityMountOptions,
  fn: string,
): string {
  const basePath = normalizeBasePath(requireString(options, "basePath", fn));
  requireString(options, "apiBase", fn);
  // Checked before anything is mounted (`mountConfig` reads them again).
  resolveMountBrand(options.brand, fn);
  mountSections(options, fn);
  const deprecated = idleTextDeprecation(idleTextOf(options, fn));
  // Once per mount (an embed checks once, when it first renders).
  // eslint-disable-next-line no-console
  if (deprecated !== undefined) console.warn(`${fn}: ${deprecated}`);
  requireMountCsrfHeader(options.csrfHeader, fn, DEFAULT_SECURITY_CSRF_HEADER);
  resolveMountUnauthorized(options.unauthorized, fn);
  return basePath;
}

/** The app's config for a mount (or an embed, `fn` naming it in errors). */
export function mountConfig(
  options: SecurityMountOptions,
  shell: SecurityUiConfig["shell"],
  fn = "mountSecurityUi",
): SecurityUiConfig {
  const basePath = normalizeBasePath(requireString(options, "basePath", fn));
  const apiBase = requireString(options, "apiBase", fn).replace(/\/+$/, "");
  return {
    version: 1,
    title: options.title ?? "Security",
    brand: resolveMountBrand(options.brand, fn),
    basePath,
    assetsPath: options.assetsPath ?? `${basePath}/assets`,
    apiBase,
    csrfHeader: requireMountCsrfHeader(
      options.csrfHeader,
      fn,
      DEFAULT_SECURITY_CSRF_HEADER,
    ),
    breakGlass: options.breakGlass === true,
    docs: options.docs ?? {
      openapi: `${apiBase}/openapi.json`,
      asyncapi: `${apiBase}/asyncapi.json`,
    },
    live: options.live ?? { path: `${apiBase}/live` },
    theme: resolveMountTheme(options.theme ?? "inherit", options.themeSource),
    layout: configLayout(options),
    shell,
    sections: mountSections(options, fn),
    unauthorized: resolveMountUnauthorized(options.unauthorized, fn),
    // The step-up page is served by `securityUi()`'s router, not mounted.
    stepUp: null,
    idleText: idleTextOf(options, fn),
  };
}

/**
 * The security app's tree for a host's options: what the mount and the
 * embed both render, from the kit's context (the `fetch`, the history, the
 * shell, `onUnauthorized`); `dispose` empties its query cache. With the
 * embed's `host` client, the UI's queries live in the host's caches, and
 * `dispose` removes the UI's own and leaves the host's.
 */
export function securityAppRender(
  options: SecurityMountOptions,
  internals: SecurityMountInternals = {},
  fn = "mountSecurityUi",
  host?: QueryClient,
): MountSetup["render"] {
  return ({ fetch, history, unauthorized, shell }) => {
    const config = mountConfig(options, shell, fn);
    const client = createSecurityClient(
      config,
      breakGlassStore(
        internals.storage === undefined ? sessionStore() : internals.storage,
      ),
      { fetch },
    );
    const queryClient =
      host !== undefined && internals.unfilteredHost === true
        ? host
        : createMountQueryClient({ retry: internals.retry, host });
    return {
      node: (
        <LiveOptionsContext value={internals.live ?? null}>
          <AppProviders
            config={config}
            client={client}
            queryClient={queryClient}
            history={history}
            unauthorized={unauthorized}
            embedded
          >
            <InsideBasePath>
              <App />
            </InsideBasePath>
          </AppProviders>
        </LiveOptionsContext>
      ),
      dispose: () => {
        void queryClient.cancelQueries();
        queryClient.clear();
      },
    };
  };
}

/** {@link mountSecurityUi} with the tests' internals. */
export function mountSecurityApp(
  element: MountElement,
  options: SecurityMountOptions,
  internals: SecurityMountInternals = {},
): MountedUi<SecurityUiSectionId> {
  const basePath = checkSecurityOptions(options, "mountSecurityUi");
  const redirect = resolveMountUnauthorized(
    options.unauthorized,
    "mountSecurityUi",
  );
  return mountUi<SecurityUiSectionId>({
    sectionLabels: SECURITY_SECTION_LABELS,
    ui: "security",
    locales: LOCALE_LOADERS,
    english: () => import("../../lib/security/english.gen.json"),
    element,
    basePath,
    options,
    unauthorizedStatuses: redirect?.statuses,
    render: securityAppRender(options, internals),
  });
}
