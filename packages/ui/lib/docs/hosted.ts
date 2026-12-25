/**
 * The bundle + shell surface a host router needs to serve the viewer itself
 * (@bunnery/common's `docsRouter` `"self-hosted"` viewer): the package's `dist/`
 * resolution and the shell/CSP builders, re-exported from one module so the
 * host imports one specifier. Everything here is server-side.
 */
import type { BunRequest, BunResponse, Logger } from "@bunnery/common";
import type { UiI18nConfig } from "../kit/browser/i18n/types";
import type { ConfigFail, UiLocaleOptionsInput } from "../kit/options";
import type { UiAssets } from "./assets";
import { createUiLanguage, sendMessagesFile } from "../kit/language";
import { MESSAGES_SUBPATH, resolveI18n } from "../kit/options";
import { DEFAULT_DIST_DIR, DEFAULT_ENTRY, resolveAssetSource } from "./assets";
import {
  DOCS_UI_BUILT_IN_LOCALES,
  DOCS_UI_MESSAGE_TABLE,
} from "./browser/messages.gen";

export { DEFAULT_DIST_DIR, DEFAULT_ENTRY, resolveAssetSource } from "./assets";
export type { UiAsset, UiAssets, UiManifest, UiManifestFile } from "./assets";
export { ASSET_CACHE_CONTROL } from "./docsUi";
export { createNonce, createShellRenderer, cspHeader } from "./shell";
// A custom colour theme (#779): checked, then applied to the bundle loader.
export { resolveThemeInput, themedAssets } from "../kit/theme";
export type { ResolvedUiTheme } from "../kit/theme";
// The `layout` option (#785): checked here, so the host needs no copy of the rules.
export { resolveLayout } from "../kit/options";
export type { UiLayout } from "../kit/browser/shared";
export type { CspOptions, ShellRenderer } from "./shell";

/** A viewer page's language, checked once, for a host that serves the page itself. */
interface HostedLanguage {
  /** Whether the page depends on `Accept-Language` (`locale` is `"auto"` and more than one language is offered): answer with `Vary: Accept-Language`. */
  readonly negotiates: boolean;
  /** The language `req` is answered in. */
  readonly localeOf: (req: BunRequest) => string;
  /**
   * The page config's `i18n` for `locale`, the host's other languages
   * fetched from `<basePath>/i18n/<locale>.json` (see {@link sendMessages}).
   */
  readonly configFor: (locale: string, basePath: string) => UiI18nConfig;
  /**
   * Answers `GET`/`HEAD <basePath>/i18n/<name>` (`name` is `<locale>.json`)
   * with the host's messages for one offered language; `false`, sending
   * nothing, for any other name.
   */
  readonly sendMessages: (
    req: BunRequest,
    res: BunResponse,
    name: string,
  ) => boolean;
}

/**
 * Checks a viewer page's language options (`locale`, `fallbackLocale`,
 * `locales`, `messages`, with the rules and messages of `docsUi()`'s), and
 * prepares what a host serving the page needs per request. A bad option is
 * `fail`'s error.
 */
export function hostedLanguage(
  options: UiLocaleOptionsInput,
  fail: ConfigFail,
): HostedLanguage {
  const i18n = resolveI18n(options, fail, {
    table: DOCS_UI_MESSAGE_TABLE,
    builtIn: DOCS_UI_BUILT_IN_LOCALES,
  });
  const language = createUiLanguage(i18n);
  return {
    negotiates: language.negotiates,
    localeOf: language.localeOf,
    configFor: (locale, basePath) => ({
      ...language.configFor(locale),
      messagesPath: `${basePath}${MESSAGES_SUBPATH}`,
    }),
    sendMessages: (req, res, name) =>
      sendMessagesFile(language, req, res, name),
  };
}

/**
 * Resolves the viewer's bundle for a host: the prebuilt `dist/` when present
 * (verified against its manifest, SRI computed over the local bytes), else an
 * in-memory `Bun.build` on the first request, once per process. This is the
 * `dev: undefined` rule of `docsUi()` — a host serving the viewer gets the
 * same assets the package would serve.
 */
export function resolveHostedAssets(logger: Logger): () => Promise<UiAssets> {
  return resolveAssetSource({
    dev: undefined,
    distDir: DEFAULT_DIST_DIR,
    entry: DEFAULT_ENTRY,
    logger,
  });
}
