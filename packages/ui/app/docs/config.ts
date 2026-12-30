import type { JsonValue } from "@bunnery/contract";
import type { DocsUiConfig } from "../../lib/docs/browser/config.ts";
import type { UiI18nConfig } from "../../lib/kit/browser/i18n/types.ts";
import { parseJson } from "@bunnery/contract";
import { DOCS_UI_CONFIG_ELEMENT_ID } from "../../lib/docs/browser/config.ts";
import { DEFAULT_PAGE_SHELL, isUiShell } from "../../lib/kit/browser/mount.ts";
import { DEFAULT_UI_LAYOUT, isUiLayout } from "../../lib/kit/browser/shared.ts";
import { isUiUnauthorized } from "../../lib/kit/browser/unauthorized.ts";
import { isResolvedUiBrandOrNull } from "../../lib/kit/browser/brand.ts";
import { isServedEncryptionOrNull } from "../kit/servedEncryption";

/** The injected configuration was missing or malformed. */
export class DocsUiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocsUiConfigError";
  }
}

/** Any value a field can hold before it is checked. */
type Unchecked =
  string | number | boolean | bigint | symbol | object | null | undefined;

/** An object's own fields, by name, before they are checked. */
type Fields = Readonly<Record<string, Unchecked>>;

/** Whether `value` is a plain object (not an array): its fields are then whatever they hold. */
function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether `value` is an array: its items are then whatever they hold. */
function isItems(value: unknown): value is readonly Unchecked[] {
  return Array.isArray(value);
}

/** The own fields of `value` when it is a plain object (not an array), else `undefined`. */
function readFields(value: unknown): Fields | undefined {
  return isFields(value) ? value : undefined;
}

/** `value` when it is a list of strings, else `undefined`. */
function readStrings(value: Unchecked): string[] | undefined {
  if (!isItems(value)) {
    return undefined;
  }
  const items: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return undefined;
    items.push(item);
  }
  return items;
}

/** A host's messages, `{ <locale>: { <key>: <text> } }`, or `undefined` when malformed. */
function readMessages(value: Unchecked): UiI18nConfig["messages"] | undefined {
  const locales = readFields(value);
  if (locales === undefined) return undefined;
  const messages: Record<string, Record<string, string>> = {};
  for (const [locale, table] of Object.entries(locales)) {
    const texts = readFields(table);
    if (texts === undefined) return undefined;
    const checked: Record<string, string> = {};
    for (const [key, text] of Object.entries(texts)) {
      if (typeof text !== "string") return undefined;
      checked[key] = text;
    }
    messages[locale] = checked;
  }
  return messages;
}

/** `i18n`: missing (`undefined`), the resolved language configuration, or `false` when malformed. */
function readI18n(value: Unchecked): UiI18nConfig | undefined | false {
  if (value === undefined) return undefined;
  const fields = readFields(value);
  if (fields === undefined) return false;
  const { option, locale, dir, fallbackLocale, messagesPath } = fields;
  const locales = readStrings(fields.locales);
  const messages = readMessages(fields.messages);
  if (
    typeof option !== "string" ||
    typeof locale !== "string" ||
    (dir !== "ltr" && dir !== "rtl") ||
    typeof fallbackLocale !== "string" ||
    locales === undefined ||
    messages === undefined ||
    (messagesPath !== null && typeof messagesPath !== "string")
  ) {
    return false;
  }
  const config: UiI18nConfig = {
    option,
    locale,
    dir,
    fallbackLocale,
    locales,
    messages,
    messagesPath,
  };
  if (fields.onDemand === undefined) return config;
  if (fields.onDemand === null) return { ...config, onDemand: null };
  const onDemand = readFields(fields.onDemand);
  if (
    onDemand === undefined ||
    (onDemand.csrfHeader !== null && typeof onDemand.csrfHeader !== "string")
  ) {
    return false;
  }
  return { ...config, onDemand: { csrfHeader: onDemand.csrfHeader } };
}

/** The string field `key`; throws when it is anything else. */
function readText(
  fields: Fields,
  key: "title" | "basePath" | "assetsPath" | "documentUrl",
): string {
  const text = fields[key];
  if (typeof text !== "string") {
    throw new DocsUiConfigError(
      `The UI configuration's "${key}" is not a string.`,
    );
  }
  return text;
}

/**
 * Checks the fields the viewer relies on before its first request. It does
 * not re-validate everything the server resolved — only enough that a stale
 * or hand-edited shell fails with a message instead of a blank page.
 */
export function parseDocsUiConfig(value: unknown): DocsUiConfig {
  const fields = readFields(value);
  if (fields === undefined) {
    throw new DocsUiConfigError("The UI configuration is not an object.");
  }
  if (fields.version !== 1) {
    throw new DocsUiConfigError(
      `Unsupported UI configuration version ${JSON.stringify(fields.version)} (expected 1).`,
    );
  }
  const title = readText(fields, "title");
  const basePath = readText(fields, "basePath");
  const assetsPath = readText(fields, "assetsPath");
  const documentUrl = readText(fields, "documentUrl");
  const csrfHeader = fields.csrfHeader;
  if (csrfHeader !== null && typeof csrfHeader !== "string") {
    throw new DocsUiConfigError(
      `The UI configuration's "csrfHeader" must be a string or null.`,
    );
  }
  const extensions = readStrings(fields.extensions);
  if (extensions === undefined) {
    throw new DocsUiConfigError(
      `The UI configuration's "extensions" must be an array of strings.`,
    );
  }
  const theme = fields.theme;
  if (theme !== "system" && theme !== "light" && theme !== "dark") {
    throw new DocsUiConfigError(`The UI configuration's "theme" is not valid.`);
  }
  // Missing in a shell from a host that mirrors the config without it (an
  // older @bunnery/common's docsRouter): the default layout.
  // A layout from before `density` (an older server, or a host mirroring the
  // config without it): compact, the default.
  const given = readFields(fields.layout);
  const layout =
    fields.layout === undefined
      ? DEFAULT_UI_LAYOUT
      : given !== undefined && given.density === undefined
        ? { ...given, density: DEFAULT_UI_LAYOUT.density }
        : fields.layout;
  if (!isUiLayout(layout)) {
    throw new DocsUiConfigError(
      `The UI configuration's "layout" must be { align, scope, maxWidth, density }.`,
    );
  }
  // Missing in a shell from before the option, or a mirrored config without
  // it (@bunnery/common's self-hosted docs viewer): the shell's frame.
  const shell = fields.shell === undefined ? DEFAULT_PAGE_SHELL : fields.shell;
  if (!isUiShell(shell)) {
    throw new DocsUiConfigError(
      `The UI configuration's "shell" must be "full", "tabs" or "none".`,
    );
  }
  const unauthorized = fields.unauthorized ?? null;
  if (unauthorized !== null && !isUiUnauthorized(unauthorized)) {
    throw new DocsUiConfigError(
      `The UI configuration's "unauthorized" must be null or { redirectTo, returnParam, statuses }.`,
    );
  }
  // Missing in a shell from before the option: no brand.
  const brand = fields.brand ?? null;
  if (!isResolvedUiBrandOrNull(brand)) {
    throw new DocsUiConfigError(
      `The UI configuration's "brand" must be null or { name, logo?, logoDark?, homeUrl? }.`,
    );
  }
  // Missing in a shell from before the option, or a mirrored config: plain requests.
  const encryption = fields.encryption ?? null;
  if (!isServedEncryptionOrNull(encryption)) {
    throw new DocsUiConfigError(
      `The UI configuration's "encryption" must be null or { publicKeys, audience? }.`,
    );
  }
  const i18n = readI18n(fields.i18n);
  if (i18n === false) {
    throw new DocsUiConfigError(
      `The UI configuration's "i18n" must be { option, locale, dir, fallbackLocale, locales, messages, messagesPath }.`,
    );
  }
  return {
    version: 1,
    title,
    basePath,
    assetsPath,
    documentUrl,
    csrfHeader,
    extensions,
    theme,
    layout,
    shell,
    unauthorized,
    brand,
    encryption,
    ...(i18n === undefined ? {} : { i18n }),
  };
}

/** Reads the {@link DocsUiConfig} the server inlined as `<script type="application/json" id="bun-api-docs-ui-config">`. */
export function readDocsUiConfig(doc: Document = document): DocsUiConfig {
  const element = doc.getElementById(DOCS_UI_CONFIG_ELEMENT_ID);
  if (!element) {
    throw new DocsUiConfigError(
      `The page has no #${DOCS_UI_CONFIG_ELEMENT_ID} element: it was not served by docsUi().`,
    );
  }
  let parsed: JsonValue;
  try {
    parsed = parseJson(element.textContent ?? "");
  } catch {
    throw new DocsUiConfigError("The UI configuration is not valid JSON.");
  }
  return parseDocsUiConfig(parsed);
}
