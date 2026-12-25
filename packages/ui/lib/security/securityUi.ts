/**
 * `securityUi()`: a {@link BunRouter} serving @bunnery/security's
 * management UI on @bunnery/ui's kit — the HTML shell (a nonce CSP, SRI, the
 * injected {@link SecurityUiConfig}) for every client route under
 * `basePath`, and the hashed bundle under `<basePath>/assets/`. Mounted
 * beside `createSecurityApi()`'s router, never under it.
 *
 * ```ts
 * const api = createSecurityApi({ ... });
 * const ui = securityUi({ api, basePath: "/security" });
 * admin.use(api.basePath, api.router);
 * admin.use(ui.basePath, ui.router);
 * ```
 */
import type { UiMountTags, UiMountTagsOptions } from "../kit/mountTags";
import type { UiAssets } from "../kit/assets";
import { mountTagsOf } from "../kit/mountTags";
import type { RouterHandler } from "@bunnery/common";
import type { ConfigFail, I18nCatalogue } from "../kit/options";
import SECURITY_UI_ENGLISH from "./english.gen.json" with { type: "json" };
import type { ResolvedApiTarget } from "../kit/apiTarget";
import type { SecurityUiConfig } from "./browser/config";
import type { SecurityUi, SecurityUiOptions } from "./types";
import { ConfigError, resolveLogger } from "@bunnery/common";
import { DEFAULT_SECURITY_CSRF_HEADER } from "@bunnery/security/control/contract";
import { isWithinPath, resolveApiTarget } from "../kit/apiTarget";
import {
  freezeConfig,
  normalizeMountPath,
  requireOptionsObject,
  resolveCommonOptions,
  resolveShell,
  resolveLayout,
  resolveUiLanguage,
} from "../kit/options";
import { connectSources } from "../kit/connect";
import { ASSETS_SUBPATH, createUiRouter, problemSender } from "../kit/serve";
import {
  SECURITY_UI_BUILT_IN_LOCALES,
  SECURITY_UI_MESSAGE_TABLE,
} from "./browser/messages.gen";
import { resolveThemeInput, themedAssets } from "../kit/theme";
import { resolveUnauthorized } from "../kit/unauthorized";
import { resolveBrand } from "../kit/browser/brand";
import { DEFAULT_DIST_DIR, DEFAULT_ENTRY, resolveAssetSource } from "./assets";
import { idleTextDeprecation, resolveIdleText } from "./idleText";
import { normalizeBasePath, securityStepUpUrl } from "./stepUpUrl";
import { resolveSecuritySections } from "./browser/sections";
import {
  resolveEncryption,
  resolveImageSources,
  resolveStylesheet,
} from "../kit/served";
import { createUiShellRenderer } from "../kit/shell";
import { SECURITY_UI_CONFIG_ELEMENT_ID } from "./browser/config";

/** Each SecurityUi's bundle loader, for {@link securityUiMountTags}. */
const mountSources = new WeakMap<object, () => Promise<UiAssets>>();

/** The UI's default mount path. */
export const DEFAULT_BASE_PATH = "/security";

/** The default page title. */
export const DEFAULT_TITLE = "Security";

/** Every option error is @bunnery/common's `ConfigError`, as @bunnery/security throws. */
const fail: ConfigFail = (message, context) =>
  new ConfigError(message, context);

/**
 * The `stepUp` option, checked: `null` without it, else the handler's
 * same-origin base path (not under the UI's own, whose catch-all would
 * answer its `GET /state`) and the page's path.
 */
function resolveStepUp(
  value: unknown,
  basePath: string,
  apiPath: string | undefined,
): SecurityUiConfig["stepUp"] {
  if (value === undefined) {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw fail("stepUp must be an object: { endpoint }", { stepUp: value });
  }
  const unknown = Object.keys(value).filter((key) => key !== "endpoint");
  if (unknown.length > 0) {
    throw fail(
      `stepUp has no option ${unknown.map((key) => `"${key}"`).join(", ")}`,
      {
        stepUp: value,
      },
    );
  }
  const { endpoint } = value as { endpoint?: unknown };
  if (
    typeof endpoint === "string" &&
    (endpoint.startsWith("//") || /^[a-z][a-z\d+.-]*:/i.test(endpoint))
  ) {
    throw fail(
      'stepUp.endpoint must be on the UI\'s own origin: an absolute path such as "/api/auth-step-up", not a URL',
      { endpoint },
    );
  }
  if (typeof endpoint === "string" && /[?#]/.test(endpoint)) {
    throw fail("stepUp.endpoint may not carry a query or a fragment", {
      endpoint,
    });
  }
  const path = normalizeMountPath(endpoint, "stepUp.endpoint", "handler", fail);
  if (isWithinPath(path, basePath)) {
    throw fail(
      `stepUp.endpoint ${path} may not equal or sit under the UI's basePath ${basePath}: the UI would answer its requests`,
      { endpoint: path, basePath },
    );
  }
  if (apiPath !== undefined && isWithinPath(path, apiPath)) {
    throw fail(
      `stepUp.endpoint ${path} may not equal or sit under the API's basePath ${apiPath}`,
      { endpoint: path, apiBasePath: apiPath },
    );
  }
  return { endpoint: path, page: securityStepUpUrl(basePath) };
}

/** Its problems' `type` is the API's: `urn:bun-security:problem:<code>`. */
const sendProblem = problemSender("urn:bun-security:problem:");

/** Where the bundle comes from; tests point these at a fixture. */
export interface SecurityUiInternals {
  /** The dist directory read when present. */
  distDir?: string;
  /** The entry built in memory without a dist. */
  entry?: string;
  /**
   * The English and built-in languages of the page `entry` builds, for a
   * fixture page with catalogues of its own. Default: the security UI's.
   */
  catalogue?: Pick<I18nCatalogue, "english" | "builtIn">;
}

/** Creates the UI with an explicit bundle source; {@link securityUi} is this with the package's own. */
export function createSecurityUi(
  options: SecurityUiOptions,
  internals: SecurityUiInternals = {},
): SecurityUi {
  requireOptionsObject(options, "securityUi()", fail);
  const hasApi = options.api !== undefined;
  const hasUrl = options.apiUrl !== undefined;
  if (hasApi === hasUrl) {
    throw fail(
      hasApi
        ? "securityUi() takes api or apiUrl, not both"
        : "securityUi() needs api (a createSecurityApi result) or apiUrl",
      {},
    );
  }
  const api = options.api;
  if (
    api !== undefined &&
    (typeof api !== "object" ||
      api === null ||
      typeof api.basePath !== "string")
  ) {
    throw fail("api must be the result of createSecurityApi()", {});
  }
  if (
    options.breakGlass !== undefined &&
    typeof options.breakGlass !== "boolean"
  ) {
    throw fail("breakGlass must be a boolean", {
      breakGlass: options.breakGlass,
    });
  }
  const basePath = normalizeBasePath(options.basePath ?? DEFAULT_BASE_PATH);
  const target: ResolvedApiTarget = api
    ? { apiBase: api.basePath, apiPath: api.basePath, apiOrigin: undefined }
    : resolveApiTarget(options.apiUrl, fail);
  if (target.apiPath !== undefined && isWithinPath(basePath, target.apiPath)) {
    throw fail(
      `basePath ${basePath} may not equal or sit under the API's basePath ${target.apiPath}`,
      { basePath, apiBasePath: target.apiPath },
    );
  }
  const { title, middleware } = resolveCommonOptions(
    options,
    DEFAULT_TITLE,
    fail,
  );
  if (options.csrfHeader === false) {
    throw fail(
      "csrfHeader cannot be false: the security API checks a CSRF header on every change, so the UI always sends one",
      { csrfHeader: false },
    );
  }
  const csrfHeader = options.csrfHeader ?? DEFAULT_SECURITY_CSRF_HEADER;
  if (
    typeof csrfHeader !== "string" ||
    !/^[a-z0-9-]{1,100}$/i.test(csrfHeader)
  ) {
    throw fail("csrfHeader must be a header name", { csrfHeader });
  }
  const theme = resolveThemeInput(options.theme, fail);
  const stepUp = resolveStepUp(options.stepUp, basePath, target.apiPath);
  const imageSources = resolveImageSources(options.imageSources, fail);
  const stylesheet = resolveStylesheet(options.stylesheet, fail);
  const language = resolveUiLanguage(options, fail, {
    english: internals.catalogue?.english ?? SECURITY_UI_ENGLISH,
    table: SECURITY_UI_MESSAGE_TABLE,
    builtIn: internals.catalogue?.builtIn ?? SECURITY_UI_BUILT_IN_LOCALES,
    dev: options.dev === true,
    basePath,
    csrfHeader: csrfHeader.toLowerCase(),
  });
  const config = freezeConfig<SecurityUiConfig>({
    version: 1,
    title,
    brand: resolveBrand(options.brand, fail, imageSources),
    basePath,
    assetsPath: `${basePath}${ASSETS_SUBPATH}`,
    apiBase: target.apiBase,
    csrfHeader: csrfHeader.toLowerCase(),
    breakGlass: api ? api.breakGlass === true : options.breakGlass === true,
    docs: {
      openapi: `${target.apiBase}/openapi.json`,
      asyncapi: `${target.apiBase}/asyncapi.json`,
    },
    live: { path: `${target.apiBase}/live` },
    theme: theme.mode,
    layout: resolveLayout(options.layout, fail),
    i18n: language.config,
    shell: resolveShell(options.shell, fail),
    sections: resolveSecuritySections(options.sections, fail),
    unauthorized: resolveUnauthorized(options.unauthorized, basePath, fail),
    encryption: resolveEncryption(options.encryption, fail),
    stepUp,
    idleText: resolveIdleText(options.idleText, fail, options.messages),
  });

  const logger = resolveLogger(options.logger).child({
    component: "security-ui",
  });
  const deprecated = idleTextDeprecation(config.idleText);
  if (deprecated !== undefined) logger.warn(deprecated);
  const loadAssets = themedAssets(
    theme,
    resolveAssetSource({
      dev: options.dev,
      distDir: internals.distDir ?? DEFAULT_DIST_DIR,
      entry: internals.entry ?? DEFAULT_ENTRY,
      logger,
      fail,
    }),
    (message) => {
      logger.warn(message);
    },
  );
  const apiPath = target.apiPath;
  const leaveApiAlone: RouterHandler = (req, _res, next) =>
    apiPath !== undefined && isWithinPath(req.path, apiPath)
      ? next("route")
      : next();
  const router = createUiRouter({
    label: "security ui",
    logger,
    problem: sendProblem,
    loadAssets,
    createRenderer: (assets, i18n) =>
      createUiShellRenderer(
        SECURITY_UI_CONFIG_ELEMENT_ID,
        i18n === undefined ? config : { ...config, i18n },
        assets,
        { stylesheet },
      ),
    imageSources,
    i18n: config.i18n,
    languageSource: language.source,
    csrfHeader: config.csrfHeader,
    connectSrc: (req) =>
      connectSources({
        host: req.get("host") ?? req.host,
        secure: req.secure,
        apiOrigin: target.apiOrigin,
        // Live updates are server-sent events: no socket to allow.
        sockets: false,
      }),
    before: [leaveApiAlone],
    middleware,
    authorize: options.authorize,
    unauthorized: config.unauthorized,
  });
  const ui = Object.freeze({
    router,
    basePath,
    config,
    stepUpUrl: stepUp?.page,
  });
  mountSources.set(ui, loadAssets);
  return ui;
}

/**
 * The security management UI: validates the options (a `ConfigError` for
 * anything unusable), resolves the app's configuration, builds the router.
 */
export function securityUi(options: SecurityUiOptions): SecurityUi {
  return createSecurityUi(options);
}

/**
 * The tags a host page includes to mount this UI from its router
 * (for a host that does not bundle it): the mount stylesheets and module by
 * their hashed URLs, with SRI. Waits for the bundle (an in-memory build on its
 * first use).
 *
 * ```ts
 * const tags = await securityUiMountTags(ui);
 * // in the page's <head>: tags.html
 * // in its script: const { mountSecurityUi } = await import(tags.module.href);
 * ```
 *
 * @throws When `ui` was not made by `securityUi()`, or its bundle has no mount module.
 */
export async function securityUiMountTags(
  ui: SecurityUi,
  options: UiMountTagsOptions = {},
): Promise<UiMountTags> {
  const load = mountSources.get(ui);
  if (load === undefined) {
    throw new TypeError("securityUiMountTags needs a UI made by securityUi()");
  }
  return mountTagsOf(await load(), ui.basePath, options);
}
