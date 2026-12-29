/**
 * `authUi()`: a {@link BunRouter} serving the sign-in pages for an app's own
 * better-auth instance — the HTML shell for every page under `basePath`
 * (with the instance's description inlined, so the first paint needs no
 * request), the hashed bundle under `<basePath>/assets/`, and the same
 * configuration at `<basePath>/config.json` for a page elsewhere.
 *
 * Its routes are registered relative to the mount, so it is mounted with
 * `app.use(ui.basePath, ui.router)`. No route changes state: every write the
 * pages make goes to better-auth.
 */
import type { RouterHandler } from "@bunnery/common";
import type { AuthUiDescription } from "@bunnery/auth/ui";
import type { ConfigFail } from "../kit/options";
import type { UiAssets } from "../kit/assets";
import type { AuthUiConfig } from "./browser/config";
import type { AuthUi, AuthUiOptions } from "./types";
import { describeAuth } from "@bunnery/auth/ui";
import { ConfigError, resolveLogger } from "@bunnery/common";
import { pageCaptcha, resolveCaptchaOptions } from "./captcha";
import { Buffer } from "node:buffer";
import { isWithinPath } from "../kit/apiTarget";
import { resolveStepUpEndpoint } from "../kit/stepUp";
import {
  freezeConfig,
  normalizeMountPath,
  requireOptionsObject,
  resolveCommonOptions,
  resolveUiLanguage,
  resolveLayout,
  resolveShell,
} from "../kit/options";
import { ASSETS_SUBPATH, createUiRouter, problemSender } from "../kit/serve";
import { resolveEncryption } from "../kit/served";
import { resolveThemeInput, themedAssets } from "../kit/theme";
import { DEFAULT_DIST_DIR, DEFAULT_ENTRY, resolveAssetSource } from "./assets";
import { AUTH_UI_HIDEABLE_PAGES } from "./browser/config";
import { authUiLinks, DEFAULT_AUTH_BASE_PATH } from "./browser/links";
import { createShellRenderer } from "./shell";
import { fieldKeyCatalogue } from "./fieldMessages";
import AUTH_UI_ENGLISH from "./english.gen.json" with { type: "json" };
import {
  AUTH_UI_BUILT_IN_LOCALES,
  AUTH_UI_MESSAGE_TABLE,
} from "./browser/messages.gen";

/** The default page title. */
export const DEFAULT_TITLE = "Sign in";

/** The path under `basePath` the configuration is served at. */
export const CONFIG_SUBPATH = "/config.json";

/** better-auth's own default base path. */
const BETTER_AUTH_BASE_PATH = "/api/auth";

/** Every option error is @bunnery/common's `ConfigError`, a dependency, not a peer. */
const fail: ConfigFail = (message, context) =>
  new ConfigError(`authUi(): ${message}`, context);

/** Its problems' `type`: `urn:bun-auth-ui:error:<code>`. */
const sendProblem = problemSender("urn:bun-auth-ui:error:");

/**
 * The `stepUp` option, checked (the kit's rule, as `securityUi()`'s):
 * `null` without it. The handler sits beside better-auth, so with better-auth
 * on another origin (`authBase` a URL) the pages could not reach it.
 */
function resolveAuthStepUp(
  value: AuthUiOptions["stepUp"],
  basePath: string,
  apiPath: string | undefined,
): AuthUiConfig["stepUp"] {
  if (value !== undefined && apiPath === undefined) {
    throw fail(
      "stepUp needs better-auth on the pages' own origin: with authBase a URL, the step-up handler's session cookie is not the pages'",
      { stepUp: value },
    );
  }
  const endpoint = resolveStepUpEndpoint(
    value,
    basePath,
    apiPath === undefined
      ? undefined
      : {
          path: apiPath,
          name: "better-auth's base path",
          contextKey: "authBase",
        },
    fail,
  );
  return endpoint === null ? null : { endpoint };
}

/** A query parameter name. */
const PARAM = /^[\w.~-]+$/;

/** A character no address of ours may hold: a control character, a space or a backslash. */
const UNSAFE = /[\s\\\p{Cc}]/u;

/** Each AuthUi's internals, for the tests. */
const configs = new WeakMap<object, () => Promise<Readonly<AuthUiConfig>>>();

/** Where the bundle comes from; tests point these at a fixture. */
export interface AuthUiInternals {
  /** The dist directory read when present. Defaults to the package's `dist/auth/`. */
  distDir?: string;
  /** The entry built in memory without a dist. Defaults to `app/auth/main.tsx`. */
  entry?: string;
}

/** better-auth's base path for `auth`, as `mountAuth` mounts it. */
function betterAuthBasePath(auth: AuthUiOptions["auth"]): string {
  // `null` passes createAuthUi()'s `typeof` check: read as possibly missing.
  const options: AuthUiOptions["auth"]["options"] | null = auth.options;
  const trim = (path: string): string => path.replace(/\/+$/, "");
  if (typeof options?.baseURL === "string") {
    try {
      const path = trim(new URL(options.baseURL).pathname);
      if (path !== "") return path;
    } catch {
      // better-auth refuses it itself.
    }
  }
  const basePath = options?.basePath;
  if (typeof basePath === "string" && basePath !== "" && basePath !== "/") {
    return trim(basePath.startsWith("/") ? basePath : `/${basePath}`);
  }
  return BETTER_AUTH_BASE_PATH;
}

/** A path on this origin: one leading `/`, no `//`, no space, control character or backslash. */
function localPath(value: string, what: string): string {
  // Checked at run time too, as every option here: a caller without types may pass anything.
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    UNSAFE.test(value)
  ) {
    throw fail(
      `${what} must be a path on this origin starting with one "/", with no spaces or backslashes`,
      { [what]: value },
    );
  }
  return value;
}

/** An absolute `http(s)` URL with no credentials. */
function webUrl(value: string, what: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw fail(`${what} must be a path or an http(s) URL`, { [what]: value });
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw fail(`${what} must use http: or https:`, { [what]: value });
  }
  if (url.username !== "" || url.password !== "") {
    throw fail(`${what} may not carry a user name or password`, {
      [what]: value,
    });
  }
  return url;
}

/** Checks `returnOrigins`: `http(s)` origins with no path. */
function resolveReturnOrigins(
  value: AuthUiOptions["returnOrigins"],
): readonly string[] {
  if (value === undefined) return Object.freeze([]);
  if (!isList(value)) {
    throw fail("returnOrigins must be an array of http(s) origins", {
      returnOrigins: value,
    });
  }
  return Object.freeze(
    value.map((origin) => {
      const url =
        typeof origin === "string" ? webUrl(origin, "returnOrigins") : null;
      if (url === null || url.origin !== origin.replace(/\/+$/, "")) {
        throw fail(
          "returnOrigins must hold origins with no path, like https://admin.example.com",
          { origin },
        );
      }
      return url.origin;
    }),
  );
}

/** Checks `pages`. */
function resolvePages(value: AuthUiOptions["pages"]): AuthUiConfig["pages"] {
  const pages = { signUp: true, forgotPassword: true };
  if (value === undefined) return pages;
  if (typeof value !== "object" || value === null || isList(value)) {
    throw fail("pages must be an object of page names and false", {
      pages: value,
    });
  }
  for (const [name, shown] of Object.entries(value)) {
    if (!isHideablePage(name)) {
      throw fail(
        `pages.${name} is not a page that can be hidden: use ${AUTH_UI_HIDEABLE_PAGES.join(", ")}`,
        { page: name },
      );
    }
    if (typeof shown !== "boolean") {
      throw fail(`pages.${name} must be a boolean`, { [name]: shown });
    }
    pages[name] = shown;
  }
  return pages;
}

/** Checks `twoFactor`. */
function resolveTwoFactor(
  value: AuthUiOptions["twoFactor"],
): AuthUiConfig["twoFactor"] {
  if (value === undefined) return { trustDevice: false };
  if (typeof value !== "object" || value === null || isList(value)) {
    throw fail("twoFactor must be an object: { trustDevice? }", {
      twoFactor: value,
    });
  }
  for (const key of Object.keys(value)) {
    if (key !== "trustDevice") {
      throw fail(`twoFactor: unknown key "${key}" (known: trustDevice)`, {
        key,
      });
    }
  }
  const { trustDevice } = value;
  if (trustDevice !== undefined && typeof trustDevice !== "boolean") {
    throw fail("twoFactor.trustDevice must be a boolean", { trustDevice });
  }
  return { trustDevice: trustDevice === true };
}

/** A non-empty string or `null`. */
function optionalText(value: string | undefined, what: string): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || value.trim() === "") {
    throw fail(`${what} must be a non-empty string`, { [what]: value });
  }
  return value;
}

/** Checks `fields`: presentation by field name. */
function resolveFields(value: AuthUiOptions["fields"]): AuthUiConfig["fields"] {
  if (value === undefined) return {};
  if (typeof value !== "object" || value === null || isList(value)) {
    throw fail("fields must be an object of field names", { fields: value });
  }
  const keys = new Set(["label", "placeholder", "help", "order", "hidden"]);
  const fields: Record<string, AuthUiConfig["fields"][string]> = {};
  for (const [name, given] of Object.entries(value)) {
    if (typeof given !== "object" || given === null || isList(given)) {
      throw fail(`fields.${name} must be an object`, { [name]: given });
    }
    for (const key of Object.keys(given)) {
      if (!keys.has(key)) {
        throw fail(
          `fields.${name}.${key} is not an option: use label, placeholder, help, order or hidden. A field's rules are the server's own`,
          { key },
        );
      }
    }
    const entry = given;
    if (
      entry.order !== undefined &&
      (typeof entry.order !== "number" || !Number.isFinite(entry.order))
    ) {
      throw fail(`fields.${name}.order must be a finite number`, {
        order: entry.order,
      });
    }
    if (entry.hidden !== undefined && typeof entry.hidden !== "boolean") {
      throw fail(`fields.${name}.hidden must be a boolean`, {
        hidden: entry.hidden,
      });
    }
    fields[name] = Object.freeze({
      label: optionalText(entry.label, `fields.${name}.label`),
      placeholder: optionalText(
        entry.placeholder,
        `fields.${name}.placeholder`,
      ),
      help: optionalText(entry.help, `fields.${name}.help`),
      order: entry.order ?? null,
      hidden: entry.hidden ?? false,
    });
  }
  return fields;
}

/** A logo: a path on this origin, or a `data:image/svg+xml` URL. */
function resolveLogo(value: string | undefined, what: string): string | null {
  if (value === undefined) return null;
  if (typeof value === "string" && /^data:image\/svg\+xml[;,]/i.test(value)) {
    return value;
  }
  if (
    typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !UNSAFE.test(value)
  ) {
    return value;
  }
  throw fail(
    `${what} must be a path on this origin or a data:image/svg+xml URL (the pages' CSP allows images from nowhere else)`,
    { [what]: value },
  );
}

/** Checks `brand`. */
function resolveBrand(value: AuthUiOptions["brand"]): AuthUiConfig["brand"] {
  if (value === undefined) return null;
  if (typeof value !== "object" || value === null || isList(value)) {
    throw fail("brand must be { name, logo?, logoDark?, homeUrl? }", {
      brand: value,
    });
  }
  const brand = value;
  for (const key of Object.keys(brand)) {
    if (!["name", "logo", "logoDark", "homeUrl"].includes(key)) {
      throw fail(
        `brand.${key} is not an option: use name, logo, logoDark or homeUrl`,
        { key },
      );
    }
  }
  const name = optionalText(brand.name, "brand.name");
  if (name === null) {
    throw fail("brand.name must be a non-empty string", { name: brand.name });
  }
  let homeUrl: string | null = null;
  if (brand.homeUrl !== undefined) {
    homeUrl =
      typeof brand.homeUrl === "string" && !brand.homeUrl.startsWith("/")
        ? webUrl(brand.homeUrl, "brand.homeUrl").href
        : localPath(brand.homeUrl, "brand.homeUrl");
  }
  return Object.freeze({
    name,
    logo: resolveLogo(brand.logo, "brand.logo"),
    logoDark: resolveLogo(brand.logoDark, "brand.logoDark"),
    homeUrl,
  });
}

/**
 * Creates the sign-in pages with an explicit bundle source. {@link authUi}
 * is this with the package's own `dist/auth/` and `app/auth/main.tsx`; tests
 * point it at a fixture.
 */
export function createAuthUi(
  options: AuthUiOptions,
  internals: AuthUiInternals = {},
): AuthUi {
  requireOptionsObject(options, "authUi()", fail);
  const { auth } = options;
  if (
    typeof auth !== "object" ||
    auth === null ||
    typeof auth.handler !== "function" ||
    typeof auth.options !== "object"
  ) {
    throw fail("auth must be the app's betterAuth({...}) instance", {});
  }
  const basePath = normalizeMountPath(
    options.basePath ?? DEFAULT_AUTH_BASE_PATH,
    "authUi(): basePath",
    "sign-in pages",
    (message, context) => new ConfigError(message, context),
  );

  // better-auth's own base path, on this origin unless authBase names another.
  let authOrigin: string | null = null;
  let authBase: string | undefined;
  if (options.authBase !== undefined) {
    if (typeof options.authBase !== "string" || options.authBase === "") {
      throw fail("authBase must be a path or an http(s) URL", {
        authBase: options.authBase,
      });
    }
    if (options.authBase.startsWith("/")) {
      authBase = localPath(options.authBase, "authBase").replace(/\/+$/, "");
    } else {
      const url = webUrl(options.authBase, "authBase");
      authOrigin = url.origin;
      authBase = options.authBase.replace(/\/+$/, "");
    }
  }
  const apiPath =
    authOrigin === null ? (authBase ?? betterAuthBasePath(auth)) : undefined;
  if (apiPath !== undefined && isWithinPath(basePath, apiPath)) {
    throw fail(
      `basePath ${basePath} is better-auth's base path ${apiPath} or under it, where mountAuth answers every request. Mount the pages beside it, e.g. at /auth with better-auth at /api/auth`,
      { basePath, authBase: apiPath },
    );
  }

  const { title, middleware } = resolveCommonOptions(
    { ...options, authorize: undefined },
    DEFAULT_TITLE,
    fail,
  );
  if ("authorize" in options && options.authorize !== undefined) {
    throw fail(
      "authorize is not an option: these pages are for people not signed in yet. Put a host's own check in middleware",
      {},
    );
  }
  const returnParam = options.returnParam ?? "returnTo";
  if (typeof returnParam !== "string" || !PARAM.test(returnParam)) {
    throw fail('returnParam must be letters, digits, "_", ".", "~" and "-"', {
      returnParam,
    });
  }
  const afterSignIn = localPath(options.afterSignIn ?? "/", "afterSignIn");
  const afterSignOut =
    options.afterSignOut === undefined
      ? null
      : localPath(options.afterSignOut, "afterSignOut");
  if (options.frame !== undefined && options.frame !== "card") {
    throw fail('frame must be "card"', { frame: options.frame });
  }
  const theme = resolveThemeInput(options.theme, fail);
  const brand = resolveBrand(options.brand);
  // The keys the app's fields name join the pages' own, so a host's
  // messages for them are checked here and its i18n is given their English.
  const fieldKeys = fieldKeyCatalogue(auth, AUTH_UI_MESSAGE_TABLE, fail);
  const language = resolveUiLanguage(options, fail, {
    english: { ...AUTH_UI_ENGLISH, ...fieldKeys.english },
    table: { ...AUTH_UI_MESSAGE_TABLE, ...fieldKeys.table },
    builtIn: AUTH_UI_BUILT_IN_LOCALES,
    dev: options.dev === true,
    basePath,
  });
  const settings = {
    // The shell puts the brand's name after it in `<title>`, as for every UI.
    title,
    basePath,
    assetsPath: `${basePath}${ASSETS_SUBPATH}`,
    afterSignIn,
    afterSignOut,
    returnParam,
    returnOrigins: resolveReturnOrigins(options.returnOrigins),
    pages: resolvePages(options.pages),
    twoFactor: resolveTwoFactor(options.twoFactor),
    fields: resolveFields(options.fields),
    frame: "card" as const,
    brand,
    theme: theme.mode,
    layout: resolveLayout(options.layout, fail),
    i18n: language.config,
    shell: resolveShell(options.shell, fail),
    encryption: resolveEncryption(options.encryption, fail),
    stepUp: resolveAuthStepUp(options.stepUp, basePath, apiPath),
  };
  const captchaOptions = resolveCaptchaOptions(options.captcha, fail);

  const logger = resolveLogger(options.logger).child({
    component: "auth-ui",
  });
  const loadBundle = themedAssets(
    theme,
    resolveAssetSource({
      dev: options.dev,
      distDir: internals.distDir ?? DEFAULT_DIST_DIR,
      entry: internals.entry ?? DEFAULT_ENTRY,
      logger,
    }),
    (message) => {
      logger.warn(message);
    },
  );

  // Read once, at the first request (or the first await of `description`).
  let described: Promise<AuthUiDescription> | undefined;
  const description = (): Promise<AuthUiDescription> =>
    (described ??= describeAuth(auth, {
      ...(authBase === undefined ? {} : { authBase }),
      logger: options.logger,
    }));
  let resolved: Promise<Readonly<AuthUiConfig>> | undefined;
  const config = (): Promise<Readonly<AuthUiConfig>> =>
    (resolved ??= description()
      .then((read) => {
        for (const name of Object.keys(settings.fields)) {
          const known =
            read.signUp.fields.some((field) => field.name === name) ||
            read.account.profileFields.some((field) => field.name === name);
          if (!known) {
            logger.warn(
              `authUi(): fields.${name} names no field of the instance; check the name against user.additionalFields`,
              { field: name },
            );
          }
        }
        const captcha = pageCaptcha(
          read.captcha,
          captchaOptions,
          (message, fields) => {
            logger.warn(message, fields);
          },
        );
        return freezeConfig<AuthUiConfig>({
          version: 1,
          ...settings,
          captcha,
          description: read,
        });
      })
      .catch((error: unknown) => {
        // A failed read is tried again on the next request.
        resolved = undefined;
        described = undefined;
        throw error;
      }));
  // The description goes into the shell, so the bundle waits for it.
  let current: Readonly<AuthUiConfig> | undefined;
  const loadAssets = async (): Promise<UiAssets> => {
    const [assets, ready] = await Promise.all([loadBundle(), config()]);
    current = ready;
    return assets;
  };

  // Serialised once: the configuration never changes after it is read.
  let configJson: string | undefined;
  /** Serves the configuration, for a page that mounts the UI elsewhere. */
  const serveConfig: RouterHandler = async (req, res) => {
    let json: string;
    try {
      json = configJson ?? (configJson = JSON.stringify(await config()));
    } catch (error) {
      logger.error("auth ui could not describe the better-auth instance", {
        error,
      });
      sendProblem(
        req,
        res,
        500,
        "INTERNAL",
        "Internal server error",
        "Internal server error",
      );
      return;
    }
    res.status(200);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method === "HEAD") {
      res.setHeader("Content-Length", String(Buffer.byteLength(json)));
      void res.end();
      return;
    }
    res.send(json);
  };

  // better-auth's base may sit under the pages' (`/auth` and `/auth/api`).
  const leaveAuthAlone: RouterHandler = (req, _res, next) =>
    apiPath !== undefined && isWithinPath(req.path, apiPath)
      ? next("route")
      : next();

  const router = createUiRouter({
    label: "auth ui",
    logger,
    problem: sendProblem,
    loadAssets,
    createRenderer: (assets, i18n) =>
      createShellRenderer(
        i18n === undefined ? current! : { ...current!, i18n },
        assets,
      ),
    i18n: settings.i18n,
    languageSource: language.source,
    connectSrc: () => [
      ...(authOrigin === null ? [] : [authOrigin]),
      ...(current?.captcha?.hosts.connect ?? []),
    ],
    scriptSrc: () => current?.captcha?.hosts.script ?? [],
    frameSrc: () => current?.captcha?.hosts.frame ?? [],
    before: [leaveAuthAlone],
    middleware,
    unauthorized: null,
    routes: [{ path: CONFIG_SUBPATH, handler: serveConfig }],
  });

  const links = authUiLinks({ basePath, returnParam });
  const ui: AuthUi = Object.freeze({
    router,
    basePath,
    links,
    unauthorized: Object.freeze({
      redirectTo: links.signIn(),
      returnParam,
    }),
    get description() {
      return description();
    },
  });
  configs.set(ui, config);
  return ui;
}

/**
 * The sign-in pages for an app's own better-auth instance: validates the
 * options (a `ConfigError` for anything unusable) and builds the router.
 *
 * ```ts
 * const ui = authUi({ auth, basePath: "/auth" });
 * app.use(ui.basePath, ui.router);
 * mountAuth(app, auth);
 * ```
 */
export function authUi(options: AuthUiOptions): AuthUi {
  return createAuthUi(options);
}

/** The configuration a UI made by {@link authUi} inlines, for the tests. */
export function authUiConfigOf(
  ui: AuthUi,
): Promise<Readonly<AuthUiConfig>> | undefined {
  return configs.get(ui)?.();
}

/** Whether `name` is a page the `pages` option may hide. */
function isHideablePage(
  name: string,
): name is (typeof AUTH_UI_HIDEABLE_PAGES)[number] {
  return AUTH_UI_HIDEABLE_PAGES.some((page) => page === name);
}

/** Whether `value` is an array, its declared type kept (`Array.isArray` would read it as `any[]`). */
function isList<T>(value: T): boolean {
  return Array.isArray(value);
}
