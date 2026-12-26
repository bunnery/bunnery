/**
 * Serving a UI: the router every UI's server function returns, shared by
 * `jobsUi()` and `docsUi()` (the kit). It answers the HTML shell for every
 * client route under the mount, the hashed bundle under `<mount>/assets/`
 * (immutable, ETag'd, a 304 for a match), and any route a UI adds (the docs
 * viewer's document), each behind the UI's guards (its middleware, then
 * `authorize`).
 *
 * Its routes are registered **relative to the mount** (`/`, `/*`,
 * `/assets/:file`), so a UI is mounted with `app.use(ui.basePath, ui.router)`
 * and `ui.router.fetch("/")` works on its own. Errors are RFC 9457 problems
 * whose `type` is the UI's own URN prefix, so each UI's wire format stays
 * its own.
 */
import type {
  BunRequest,
  BunResponse,
  Logger,
  RouterHandler,
} from "@bunnery/common";
import type { UiAsset, UiAssets } from "./assets";
import type { UiUnauthorized } from "./browser/unauthorized";
import type { UiAuthorizeResult } from "./browser/shared";
import type { ShellRenderer } from "./shell";
import type { UiI18nConfig } from "./browser/i18n/types";
import { BunRouter } from "@bunnery/common";
import { ASSET_CACHE_CONTROL } from "./browser/shared";
import { createNonce, pageCspHeader } from "./shell";
import type { UiLanguageSource } from "./options";
import { createUiLanguage, sendMessagesFile, sendWanted } from "./language";
import { MESSAGES_SUBPATH } from "./options";
import { redirectsDenial, sendUnauthorizedRedirect } from "./unauthorized";

/** The path under a UI's `basePath` its bundle is served from. */
export const ASSETS_SUBPATH = "/assets";

/** The path under a UI's `basePath` of its mount module's alias. */
export const MOUNT_MODULE_SUBPATH = "/mount.js";

/** The path under a UI's `basePath` of its mount stylesheet's alias. */
export const MOUNT_STYLESHEET_SUBPATH = "/mount.css";

/** `Cache-Control` for the unhashed mount aliases: revalidated every time, since a deploy changes what they name. */
export const MOUNT_ALIAS_CACHE_CONTROL = "no-cache";

/**
 * The bodies of a bundle's mount aliases, or `undefined` without a mount
 * module: `/mount.js` re-exports the hashed module (`export * from
 * "./assets/mount-<hash>.js"`, resolved against the alias's own URL), and
 * `/mount.css` is the scoped stylesheets, in order (a custom theme's
 * after the entry's).
 */
export function mountAliases(
  assets: UiAssets,
): { js: string; css: string } | undefined {
  const mount = assets.mount;
  if (mount?.js === undefined) return undefined;
  const decoder = new TextDecoder();
  return {
    js: `export * from ".${ASSETS_SUBPATH}/${mount.js}";\n`,
    css: mount.css
      .map((name) => decoder.decode(assets.files.get(name)!.body))
      .join("\n"),
  };
}

/** Sends an RFC 9457 problem: `(req, res, status, code, title, detail)`. */
export type ProblemSender = (
  req: BunRequest,
  res: BunResponse,
  status: number,
  code: string,
  title: string,
  detail: string,
) => void;

/**
 * A {@link ProblemSender} whose `type` is `typePrefix` and the code
 * (`"urn:bun-jobs:error:"` for the jobs UI, as its API; the docs viewer's
 * `"urn:bun-api-docs-ui:error:"`). `no-store`, `nosniff`, no body for `HEAD`.
 */
export function problemSender(typePrefix: string): ProblemSender {
  return (req, res, status, code, title, detail) => {
    res.status(status);
    res.setHeader("Content-Type", "application/problem+json");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method === "HEAD") {
      void res.end();
      return;
    }
    res.send(
      JSON.stringify({
        type: `${typePrefix}${code}`,
        title,
        status,
        code,
        detail,
        instance: req.path,
      }),
    );
  };
}

/** Answers 500 with the problem every UI uses for an internal failure. */
function sendInternal(
  problem: ProblemSender,
  req: BunRequest,
  res: BunResponse,
): void {
  problem(
    req,
    res,
    500,
    "INTERNAL",
    "Internal server error",
    "Internal server error",
  );
}

/** An `authorize` answer, normalised. */
export type UiDecision =
  | { allow: true }
  | {
      allow: false;
      status: 401 | 403;
      reason?: string;
    };

/**
 * Normalises an `authorize` answer, as the @bunnery/jobs API's own `decide` does:
 * a denial is 401 only for `status: 401`, 403 for any other status, and
 * anything unrecognised denies with 403.
 */
export function decide(result: unknown): UiDecision {
  if (result === true) {
    return { allow: true };
  }
  if (typeof result === "object" && result !== null && "allow" in result) {
    const answer = result as {
      allow: unknown;
      status?: unknown;
      reason?: unknown;
    };
    if (answer.allow === true) {
      return { allow: true };
    }
    if (answer.allow === false) {
      return {
        allow: false,
        status: answer.status === 401 ? 401 : 403,
        ...(typeof answer.reason === "string" && answer.reason !== ""
          ? { reason: answer.reason }
          : {}),
      };
    }
  }
  return { allow: false, status: 403 };
}

/** What a UI's `authorize` is told about the request (`JobsUiAuthorizeContext`, `DocsUiAuthorizeContext`, `SecurityUiAuthorizeContext`). */
export interface UiAuthorizeContext {
  /** `true` for a bundle file under `<basePath>/assets/`. */
  asset: boolean;
  /** The request's full path (no query string). */
  path: string;
}

/**
 * A UI's `authorize` option, the same type in every UI (`JobsUiAuthorize`,
 * `SecurityUiAuthorize` and `DocsUiAuthorize` are this): decides whether a
 * request may load the UI's page and bundle, from the request and what
 * `Context` tells about it. May be async; a throw (or a rejection) is a
 * 500. Its answer is a {@link UiAuthorizeResult}; at run time anything else
 * denies with 403.
 */
export type UiAuthorize<Context = UiAuthorizeContext> = (
  req: BunRequest,
  context: Context,
) => UiAuthorizeResult | Promise<UiAuthorizeResult>;

/** Inputs to {@link authorizeStep}. */
export interface AuthorizeStepOptions {
  /** The UI's `authorize` option. */
  authorize: UiAuthorize;
  /** Whether the route serves a bundle file (`context.asset`). */
  asset: boolean;
  /**
   * Whether a denial of a page navigation on this route may answer with the
   * `unauthorized` redirect: the shell's routes only, never a bundle file or
   * a document.
   */
  shell: boolean;
  /** Receives the error when `authorize` throws. */
  logger: Logger;
  /** The UI's name in log messages (`"jobs ui"`, `"api docs ui"`). */
  label: string;
  /** The resolved `unauthorized` option, or `null` when it is off. */
  unauthorized: UiUnauthorized | null;
  /** Sends the UI's problems. */
  problem: ProblemSender;
}

/**
 * The `authorize` step of a UI route. A throw (or rejection) is a 500. With
 * `unauthorized`, a denial whose status it lists answers a page navigation of
 * the shell with a 303 to the target; a bundle file, a document and anything
 * that is not a navigation keep the problem.
 */
export function authorizeStep(options: AuthorizeStepOptions): RouterHandler {
  const { authorize, asset, shell, logger, label, unauthorized, problem } =
    options;
  return async (req, res, next) => {
    const context: UiAuthorizeContext = { asset, path: req.path };
    let decision: UiDecision;
    try {
      decision = decide(await authorize(req, context));
    } catch (error) {
      logger.error(`${label} authorize threw; refusing the request`, {
        error,
        path: req.path,
      });
      sendInternal(problem, req, res);
      return;
    }
    if (decision.allow) {
      return next();
    }
    if (redirectsDenial(unauthorized, shell, decision.status, req)) {
      sendUnauthorizedRedirect(req, res, unauthorized);
      return;
    }
    if (decision.status === 401) {
      problem(
        req,
        res,
        401,
        "UNAUTHORIZED",
        "Authentication required",
        decision.reason ?? "Authentication required",
      );
    } else {
      problem(
        req,
        res,
        403,
        "FORBIDDEN",
        "Forbidden",
        decision.reason ?? "Not allowed to open this page",
      );
    }
  };
}

/**
 * A route a UI adds beside the shell and the bundle, e.g. the docs viewer's
 * `/document.json`. It runs behind the same guards, as neither a bundle file
 * (`context.asset` is `false`) nor the shell (a denial is never redirected).
 */
export interface UiExtraRoute {
  /** The path, relative to the mount. */
  path: string;
  /** Answers the request, once the guards let it through. */
  handler: RouterHandler;
}

/** Inputs to {@link createUiRouter}. */
export interface UiRouterOptions {
  /** The UI's name in log messages (`"jobs ui"`, `"api docs ui"`). */
  label: string;
  /** Receives a failed bundle load. */
  logger: Logger;
  /** Sends the UI's problems. */
  problem: ProblemSender;
  /** Loads the bundle (a `resolveAssetSource` result); the first request waits for it. */
  loadAssets: () => Promise<UiAssets>;
  /**
   * Prepares the shell for the loaded bundle: once, or once per language
   * with {@link i18n}, given that language's page `i18n`.
   */
  createRenderer: (assets: UiAssets, i18n?: UiI18nConfig) => ShellRenderer;
  /**
   * The UI's resolved language options (its config's `i18n`). With them the
   * shell is answered in the request's language (`Accept-Language` when
   * `locale` is `"auto"`, with `Vary: Accept-Language`), and
   * `<basePath>/i18n/<locale>.json` serves the host's messages for each
   * offered language. Without them the shell is one page.
   */
  i18n?: UiI18nConfig;
  /**
   * Where the UI's messages also come from (`resolveUiLanguage()`'s
   * `source`): the app's `i18n`, or the instance made for source functions.
   * Default: none, so the messages are the config's.
   */
  languageSource?: UiLanguageSource;
  /**
   * The header the UI's page sends on every change for a CSRF check, or
   * `null` for none: `POST <basePath>/i18n/<locale>/wanted` requires it.
   * Default: `null`.
   */
  csrfHeader?: string | null;
  /** The shell's `connect-src` sources after `'self'`, for this request. */
  connectSrc: (req: BunRequest) => readonly string[];
  /** The shell's `script-src` sources after `'self'` and the nonce, for this request. Defaults to none. */
  scriptSrc?: (req: BunRequest) => readonly string[];
  /** The shell's `frame-src` sources after `'self'`, for this request. Defaults to none. */
  frameSrc?: (req: BunRequest) => readonly string[];
  /** The UI's checked `imageSources`, after `img-src`'s `'self' data:`. Default: none. */
  imageSources?: readonly string[];
  /**
   * Handlers run first on every route, ahead of `middleware` (the jobs UI
   * steps aside there for a request under its API's path). Defaults to none.
   */
  before?: readonly RouterHandler[];
  /** The UI's `middleware` option, run on every route before `authorize`. */
  middleware: readonly RouterHandler[];
  /** The UI's `authorize` option; every route is open without one. */
  authorize?: UiAuthorize;
  /** The resolved `unauthorized` option, or `null` when it is off. */
  unauthorized: UiUnauthorized | null;
  /** Routes the UI adds, registered after the bundle's and before the shell's catch-all. */
  routes?: readonly UiExtraRoute[];
}

/**
 * Builds a UI's router: for `GET` and `HEAD`, `/assets/:file` (one segment;
 * `/assets` and anything deeper under it is a 404, never the shell), then the
 * UI's own routes, then `/` and `/*` (the shell); with languages, also
 * `POST /i18n/:locale/wanted`. Every route is
 * `.describe({ hidden: true })`, so none appears in the documents
 * `generateOpenApi()` makes of the app the UI is mounted in. Every route runs `before`,
 * then `middleware`, then `authorize` ({@link authorizeStep}) when set. The
 * bundle is loaded on the first request that needs it; a load failure is
 * logged and answered 500.
 */
export function createUiRouter(options: UiRouterOptions): BunRouter {
  const { label, logger, problem, loadAssets, createRenderer } = options;
  const language =
    options.i18n === undefined
      ? undefined
      : createUiLanguage(options.i18n, options.languageSource);

  // The shell is rendered from the bundle, so it waits for the first load;
  // with languages, one renderer per language answered, made on first use.
  let renderer: { assets: UiAssets; render: ShellRenderer } | undefined;
  const renderers = new Map<
    string,
    { generation: number; render: ShellRenderer }
  >();
  const ready = async (): Promise<{
    assets: UiAssets;
    render: ShellRenderer;
  }> => {
    if (renderer === undefined) {
      const assets = await loadAssets();
      renderer ??= {
        assets,
        render:
          language === undefined
            ? createRenderer(assets)
            : createRenderer(assets, language.configFor(options.i18n!.locale)),
      };
    }
    return renderer;
  };
  /** The renderer of the language `req` is answered in. */
  const rendererFor = (
    loaded: { assets: UiAssets; render: ShellRenderer },
    req: BunRequest,
  ): ShellRenderer => {
    if (language === undefined) return loaded.render;
    const locale = language.localeOf(req);
    const generation = language.generation();
    let made = renderers.get(locale);
    if (made?.generation !== generation) {
      made = {
        generation,
        render: createRenderer(loaded.assets, language.configFor(locale)),
      };
      renderers.set(locale, made);
    }
    return made.render;
  };
  /** Loads the bundle, or answers 500 and returns `undefined`. */
  const readyOrFail = async (
    req: BunRequest,
    res: BunResponse,
  ): Promise<{ assets: UiAssets; render: ShellRenderer } | undefined> => {
    try {
      return await ready();
    } catch (error) {
      logger.error(`${label} could not load its bundle`, { error });
      sendInternal(problem, req, res);
      return undefined;
    }
  };

  const serveShell: RouterHandler = async (req, res) => {
    const loaded = await readyOrFail(req, res);
    if (!loaded) {
      return;
    }
    const preparing = language?.prepare(language.localeOf(req));
    if (preparing !== undefined) await preparing;
    const nonce = createNonce();
    const html = rendererFor(loaded, req)(nonce);
    res.status(200);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    if (language?.negotiates === true) {
      res.setHeader("Vary", "Accept-Language");
    }
    const connectSrc = options.connectSrc(req);
    res.setHeader(
      "Content-Security-Policy",
      pageCspHeader(
        {
          nonce,
          connectSrc,
          scriptSrc: options.scriptSrc?.(req),
          frameSrc: options.frameSrc?.(req),
        },
        options.imageSources ?? [],
      ),
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (req.method === "HEAD") {
      void res.end();
      return;
    }
    res.send(html);
  };

  /** `<basePath>/i18n/<locale>.json`: the host's messages for one offered language. */
  const serveMessages: RouterHandler = async (req, res) => {
    const name = (req.params as Record<string, string | undefined>).file ?? "";
    const locale = name.endsWith(".json") ? name.slice(0, -5) : undefined;
    const preparing =
      locale === undefined ? undefined : language!.prepare(locale);
    if (preparing !== undefined) await preparing;
    if (!sendMessagesFile(language!, req, res, name)) {
      problem(
        req,
        res,
        404,
        "NOT_FOUND",
        "Not found",
        `No messages ${req.path}`,
      );
    }
  };

  /** `POST <basePath>/i18n/<locale>/wanted`: the keys a page shows without a text, to machine-translate. */
  const serveWanted: RouterHandler = (req, res) =>
    sendWanted(
      language!,
      req,
      res,
      (req.params as Record<string, string | undefined>).locale ?? "",
      options.csrfHeader ?? null,
      (status, code, title, detail) =>
        problem(req, res, status, code, title, detail),
    );

  const serveAsset: RouterHandler = async (req, res) => {
    const loaded = await readyOrFail(req, res);
    if (!loaded) {
      return;
    }
    const name = (req.params as Record<string, string | undefined>).file;
    const file: UiAsset | undefined =
      name === undefined ? undefined : loaded.assets.files.get(name);
    if (file === undefined) {
      problem(req, res, 404, "NOT_FOUND", "Not found", `No asset ${req.path}`);
      return;
    }
    res.setHeader("Content-Type", file.type);
    res.setHeader("Cache-Control", ASSET_CACHE_CONTROL);
    res.setHeader("ETag", file.etag);
    res.setHeader("X-Content-Type-Options", "nosniff");
    const match = req.get("if-none-match");
    if (
      match !== null &&
      match
        .split(",")
        .some((tag) => tag.trim().replace(/^W\//, "") === file.etag)
    ) {
      res.status(304);
      void res.end();
      return;
    }
    res.status(200);
    if (req.method === "HEAD") {
      res.setHeader("Content-Length", String(file.size));
      void res.end();
      return;
    }
    res.send(file.body);
  };

  /** Serves one mount alias, `/mount.js` or `/mount.css`, revalidated with a strong ETag. */
  const serveMountAlias =
    (kind: "js" | "css"): RouterHandler =>
    async (req, res) => {
      const loaded = await readyOrFail(req, res);
      if (!loaded) {
        return;
      }
      const aliases = mountAliases(loaded.assets);
      if (aliases === undefined) {
        problem(
          req,
          res,
          404,
          "NOT_FOUND",
          "Not found",
          `No asset ${req.path}`,
        );
        return;
      }
      const body = aliases[kind];
      const etag = `"${new Bun.CryptoHasher("sha256").update(body).digest("hex").slice(0, 32)}"`;
      res.setHeader(
        "Content-Type",
        kind === "js"
          ? "text/javascript; charset=utf-8"
          : "text/css; charset=utf-8",
      );
      res.setHeader("Cache-Control", MOUNT_ALIAS_CACHE_CONTROL);
      res.setHeader("ETag", etag);
      res.setHeader("X-Content-Type-Options", "nosniff");
      const match = req.get("if-none-match");
      if (
        match !== null &&
        match.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag)
      ) {
        res.status(304);
        void res.end();
        return;
      }
      res.status(200);
      if (req.method === "HEAD") {
        res.setHeader(
          "Content-Length",
          String(new TextEncoder().encode(body).byteLength),
        );
        void res.end();
        return;
      }
      res.send(body);
    };

  const notFound: RouterHandler = (req, res) => {
    problem(req, res, 404, "NOT_FOUND", "Not found", `No asset ${req.path}`);
  };

  const { authorize, before = [], middleware, routes = [] } = options;
  /** The guards of one route, made per registration. */
  const guards = (asset: boolean, shell: boolean): RouterHandler[] => [
    ...before,
    ...middleware,
    ...(authorize
      ? [
          authorizeStep({
            authorize,
            asset,
            shell,
            logger,
            label,
            unauthorized: options.unauthorized,
            problem,
          }),
        ]
      : []),
  ];

  const router = new BunRouter();
  for (const verb of ["get", "head"] as const) {
    const add = router[verb].bind(router) as unknown as (
      path: string,
      ...callbacks: RouterHandler[]
    ) => unknown;
    // Each route is the UI's own, not the host's API: hidden from the
    // documents `generateOpenApi()` makes of the app it is mounted in, as
    // @bunnery/common's `docsRouter` hides its routes.
    const register = (path: string, ...callbacks: RouterHandler[]): void => {
      add(path, ...callbacks);
      router.describe({ hidden: true });
    };
    // `:file` is one segment; anything deeper under the assets path is a 404,
    // never the shell. (A named `*file` would lose its name when the router is
    // mounted — @bunnery/common flattens it to a positional wildcard.)
    register(`${ASSETS_SUBPATH}/:file`, ...guards(true, false), serveAsset);
    register(ASSETS_SUBPATH, ...guards(true, false), notFound);
    register(`${ASSETS_SUBPATH}/*`, ...guards(true, false), notFound);
    register(
      MOUNT_MODULE_SUBPATH,
      ...guards(true, false),
      serveMountAlias("js"),
    );
    register(
      MOUNT_STYLESHEET_SUBPATH,
      ...guards(true, false),
      serveMountAlias("css"),
    );
    if (language !== undefined) {
      register(
        `${MESSAGES_SUBPATH}/:file`,
        ...guards(false, false),
        serveMessages,
      );
      register(MESSAGES_SUBPATH, ...guards(false, false), notFound);
      register(`${MESSAGES_SUBPATH}/*`, ...guards(false, false), notFound);
    }
    for (const route of routes) {
      register(route.path, ...guards(false, false), route.handler);
    }
    register("/", ...guards(false, true), serveShell);
    register("/*", ...guards(false, true), serveShell);
  }
  if (language !== undefined) {
    // Hidden like the rest, and behind the same guards.
    (
      router.post.bind(router) as unknown as (
        path: string,
        ...callbacks: RouterHandler[]
      ) => unknown
    )(
      `${MESSAGES_SUBPATH}/:locale/wanted`,
      ...guards(false, false),
      serveWanted,
    );
    router.describe({ hidden: true });
  }
  return router;
}
