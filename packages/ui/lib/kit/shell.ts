import type { UiAssets } from "./assets";
/**
 * The HTML shell: the one page every client route of a UI answers with, and
 * the Content-Security-Policy it is served under. Shared by every UI of the
 * package (the kit); each passes its own configuration and the id of the
 * element carrying it.
 *
 * Everything in it is fixed per mount except the nonce, which is fresh per
 * request. The configuration travels as a nonce'd
 * `<script type="application/json">`, escaped for a script context, so a title
 * containing `</script>` cannot end the element early.
 */
import type { UiTheme } from "./browser/shared";
import type { ResolvedUiBrand } from "./browser/brand";
import type { UiI18nConfig } from "./browser/i18n/types";
import { localeChain } from "./browser/i18n/locale";
import { Buffer } from "node:buffer";
import { brandedTitle } from "./browser/brand";

/** A fresh CSP nonce: 128 random bits, base64. */
export function createNonce(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString(
    "base64",
  );
}

/** Escapes text for an HTML text node or a quoted attribute value. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Serialises a value as JSON that is safe inside a `<script>` element: `<`,
 * `>` and `&` become `<`/`>`/`&` (so neither `</script>` nor
 * `<!--` can appear), and U+2028/U+2029 are escaped too. The result is still
 * valid JSON that parses back to the same value.
 */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll(/\u2028/g, "\\u2028")
    .replaceAll(/\u2029/g, "\\u2029");
}

/** The `color-scheme` meta value for a theme, so the first paint matches it. */
function colorScheme(theme: UiTheme): string {
  return theme === "system" ? "light dark" : theme;
}

/** Inputs to {@link cspHeader}. */
export interface CspOptions {
  /** This request's nonce. */
  nonce: string;
  /**
   * `connect-src` sources after `'self'`: for the jobs UI from
   * `connectSources`, for the docs viewer a cross-origin document's origin
   * (`documentOriginSource`; both in `lib/kit/connect.ts`). A source that is
   * not a single CSP token (whitespace, `;` or `,`) is dropped rather than
   * written into the header. Defaults to none.
   */
  connectSrc?: readonly string[];
  /**
   * `script-src` sources after `'self'` and the nonce: a CAPTCHA provider's
   * script host, for a UI that shows its widget. A source that is not a
   * single CSP token is dropped, as for `connectSrc`. Defaults to none.
   */
  scriptSrc?: readonly string[];
  /**
   * `frame-src` sources after `'self'`: a CAPTCHA provider's widget frame.
   * Without any, no `frame-src` is written and frames fall back to
   * `default-src 'self'`. A source that is not a single CSP token is
   * dropped. Defaults to none.
   */
  frameSrc?: readonly string[];
}

/** One CSP source expression: no whitespace, `;` or `,` that could end it early. */
const CSP_TOKEN = /^[^\s;,]+$/;

/**
 * The shell's Content-Security-Policy. Scripts only from this origin and
 * carrying the nonce; styles only from files (no inline `<style>`, no `style`
 * attributes in markup — setting `element.style` from script is still fine);
 * connections to `'self'` plus `connectSrc`; `scriptSrc` and `frameSrc` add
 * a widget's hosts (a CAPTCHA provider's) where a UI shows one.
 */
export function cspHeader(options: CspOptions): string {
  return pageCspHeader(options, []);
}

/**
 * {@link cspHeader} with a served UI's `imageSources` after `img-src`'s
 * `'self' data:` (a source that is not a single CSP token is dropped).
 */
export function pageCspHeader(
  options: CspOptions,
  imageSources: readonly string[],
): string {
  const tokens = (sources: readonly string[] | undefined): string[] =>
    (sources ?? []).filter((source) => CSP_TOKEN.test(source));
  const connect = ["'self'", ...tokens(options.connectSrc)];
  const script = [
    "'self'",
    `'nonce-${options.nonce}'`,
    ...tokens(options.scriptSrc),
  ];
  const frame = tokens(options.frameSrc);
  const images = ["'self'", "data:", ...tokens(imageSources)];
  return [
    "default-src 'self'",
    `script-src ${script.join(" ")}`,
    "style-src 'self'",
    `img-src ${images.join(" ")}`,
    `connect-src ${connect.join(" ")}`,
    ...(frame.length === 0 ? [] : [`frame-src 'self' ${frame.join(" ")}`]),
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join("; ");
}

/** A renderer for one mount: fixed parts computed once, the nonce per call. */
export type ShellRenderer = (nonce: string) => string;

/** What the shell reads from a UI's configuration; the whole object is inlined. */
export interface ShellConfig {
  /** The page title. */
  title: string;
  /** The app's brand: its name follows the title in `<title>`. Default: none. */
  brand?: ResolvedUiBrand | null;
  /** Path the hashed assets are served from, e.g. `"/jobs/assets"`. */
  assetsPath: string;
  /** Initial colour scheme: sets the `color-scheme` meta, so the first paint matches it. */
  theme: UiTheme;
  /**
   * The language the page starts in: `<html lang dir>`, and a
   * `<link rel="modulepreload">` (with its integrity) for each built-in
   * translation its chain uses, so the language loads beside the entry.
   * Without it the page is English, left to right.
   */
  i18n?: Pick<UiI18nConfig, "locale" | "dir"> &
    Partial<Pick<UiI18nConfig, "fallbackLocale">>;
}

/** What a served page adds to the shell beyond its config. */
export interface ShellPage {
  /** The `stylesheet` option, checked: linked after the UI's own stylesheets. Default: none. */
  stylesheet?: string | null;
}

/**
 * Prepares the shell for a mount and a bundle. The returned function only
 * splices a nonce in. `elementId` is the id of the
 * `<script type="application/json">` carrying `config`, which the UI's app
 * reads before its first request (`JOBS_UI_CONFIG_ELEMENT_ID`,
 * `DOCS_UI_CONFIG_ELEMENT_ID`).
 */
export function createUiShellRenderer(
  elementId: string,
  config: ShellConfig,
  assets: UiAssets,
  page: ShellPage = {},
): ShellRenderer {
  const id = escapeHtml(elementId);
  const href = (name: string): string =>
    escapeHtml(`${config.assetsPath}/${encodeURIComponent(name)}`);
  const integrity = (name: string): string =>
    escapeHtml(assets.files.get(name)?.integrity ?? "");
  const stylesheets = assets.entry.css
    .map(
      (name) =>
        `<link rel="stylesheet" href="${href(name)}" integrity="${integrity(name)}">`,
    )
    .concat(
      page.stylesheet == null
        ? []
        : [`<link rel="stylesheet" href="${escapeHtml(page.stylesheet)}">`],
    )
    .join("\n    ");
  const title = escapeHtml(brandedTitle(config.title, config.brand));
  const json = jsonForScript(config);
  const js = assets.entry.js;
  const scheme = colorScheme(config.theme);
  const lang = escapeHtml(config.i18n?.locale ?? "en");
  const dir = config.i18n?.dir === "rtl" ? "rtl" : "ltr";
  const chunks = assets.locales ?? {};
  const preloads = (
    config.i18n === undefined
      ? []
      : localeChain(
          config.i18n.locale,
          config.i18n.fallbackLocale ?? config.i18n.locale,
        )
  ).flatMap((tag) => (Object.hasOwn(chunks, tag) ? [chunks[tag]!] : []));

  return (nonce) => {
    const n = escapeHtml(nonce);
    const preload = preloads
      .map(
        (name) =>
          `\n    <link rel="modulepreload" href="${href(name)}" integrity="${integrity(name)}" nonce="${n}">`,
      )
      .join("");
    return `<!doctype html>
<html lang="${lang}" dir="${dir}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="${scheme}">
    <meta property="csp-nonce" nonce="${n}">
    <title>${title}</title>
    <link rel="icon" href="data:,">
    ${stylesheets}
    <script type="application/json" id="${id}" nonce="${n}">${json}</script>
    <script type="module" src="${href(js)}" integrity="${integrity(js)}" nonce="${n}"></script>${preload}
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>
`;
  };
}
