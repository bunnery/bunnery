import type { JsonObject, JsonValue } from "@bunnery/contract";
import { parseJson } from "@bunnery/contract";
import type {
  JobsUiConfig,
  JobsUiSections,
} from "../../lib/jobs/browser/config.ts";
import { DEFAULT_PAGE_SHELL, isUiShell } from "../../lib/kit/browser/mount.ts";
import { DEFAULT_UI_LAYOUT, isUiLayout } from "../../lib/kit/browser/shared.ts";
import { isServedEncryptionOrNull } from "../kit/servedEncryption";
import { isUiUnauthorized } from "../../lib/kit/browser/unauthorized";
import { JOBS_UI_CONFIG_ELEMENT_ID } from "../../lib/jobs/browser/config.ts";
import { isResolvedUiBrandOrNull } from "../../lib/kit/browser/brand.ts";

/** The injected configuration was missing or malformed. */
export class UiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UiConfigError";
  }
}

/** The fields of `value` when it is a JSON object (not an array), else `undefined`. */
function readFields(value: JsonValue | undefined): JsonObject | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value
    : undefined;
}

/** The sections a configuration may switch, beside `manage` and `docs`. */
const OPTIONAL_SECTIONS = [
  "summoning",
  "overview",
  "queues",
  "workers",
  "providers",
  "runners",
  "events",
] as const;

/** `value` as the app's sections, or `undefined` when `manage` or `docs` is not a boolean. */
function readSections(
  value: JsonValue | undefined,
): JobsUiSections | undefined {
  const fields = readFields(value);
  if (
    fields === undefined ||
    typeof fields.manage !== "boolean" ||
    typeof fields.docs !== "boolean"
  ) {
    return undefined;
  }
  const sections: JobsUiSections = { manage: fields.manage, docs: fields.docs };
  for (const key of OPTIONAL_SECTIONS) {
    const on = fields[key];
    if (typeof on === "boolean") sections[key] = on;
  }
  return sections;
}

/**
 * Checks the fields the app relies on before its first request. It does not
 * re-validate everything the server resolved — only enough that a stale or
 * hand-edited shell fails with a message instead of a blank page.
 */
export function parseUiConfig(value: JsonValue): JobsUiConfig {
  const fields = readFields(value);
  if (fields === undefined) {
    throw new UiConfigError("The UI configuration is not an object.");
  }
  if (fields.version !== 1) {
    throw new UiConfigError(
      `Unsupported UI configuration version ${JSON.stringify(fields.version)} (expected 1).`,
    );
  }
  for (const key of ["title", "basePath", "assetsPath", "apiBase"] as const) {
    if (typeof fields[key] !== "string") {
      throw new UiConfigError(
        `The UI configuration's "${key}" is not a string.`,
      );
    }
  }
  const csrfHeader = fields.csrfHeader;
  if (csrfHeader !== null && typeof csrfHeader !== "string") {
    throw new UiConfigError(
      `The UI configuration's "csrfHeader" must be a string or null.`,
    );
  }
  const sections = readSections(fields.sections);
  if (sections === undefined) {
    throw new UiConfigError(`The UI configuration's "sections" is missing.`);
  }
  const theme = fields.theme;
  if (theme !== "system" && theme !== "light" && theme !== "dark") {
    throw new UiConfigError(`The UI configuration's "theme" is not valid.`);
  }
  // Missing in a shell from before the option existed: off.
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
    throw new UiConfigError(
      `The UI configuration's "layout" must be { align, scope, maxWidth, density }.`,
    );
  }
  // Missing in a shell from before the option, or a mirrored config without
  // it (@bunnery/common's self-hosted docs viewer): the shell's frame.
  const shell = fields.shell === undefined ? DEFAULT_PAGE_SHELL : fields.shell;
  if (!isUiShell(shell)) {
    throw new UiConfigError(
      `The UI configuration's "shell" must be "full", "tabs" or "none".`,
    );
  }
  const unauthorized = fields.unauthorized ?? null;
  if (unauthorized !== null && !isUiUnauthorized(unauthorized)) {
    throw new UiConfigError(
      `The UI configuration's "unauthorized" must be null or { redirectTo, returnParam, statuses }.`,
    );
  }
  // Missing in a shell from before the option: no brand.
  const brand = fields.brand ?? null;
  if (!isResolvedUiBrandOrNull(brand)) {
    throw new UiConfigError(
      `The UI configuration's "brand" must be null or { name, logo?, logoDark?, homeUrl? }.`,
    );
  }
  // Missing in a shell from before the option: plain requests.
  const encryption = fields.encryption ?? null;
  if (!isServedEncryptionOrNull(encryption)) {
    throw new UiConfigError(
      `The UI configuration's "encryption" must be null or { publicKeys, audience? }.`,
    );
  }
  return configView(fields, {
    sections,
    layout,
    shell,
    unauthorized,
    brand,
    encryption,
  });
}

/** The fields `parseUiConfig` checks, some with a default for an older shell. */
type CheckedFields = Pick<
  JobsUiConfig,
  "sections" | "layout" | "shell" | "unauthorized" | "brand" | "encryption"
>;

/**
 * The configuration as the app reads it: the fields `parseUiConfig` checked,
 * and the rest as the server resolved them.
 */
function configView(fields: JsonObject, checked: CheckedFields): JobsUiConfig {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the configuration jobsUi() resolved and inlined; its server checked every field
  return { ...fields, ...checked } as JobsUiConfig;
}

/** Reads the {@link JobsUiConfig} the server inlined as `<script type="application/json" id="bun-jobs-ui-config">`. */
export function readUiConfig(doc: Document = document): JobsUiConfig {
  const element = doc.getElementById(JOBS_UI_CONFIG_ELEMENT_ID);
  if (!element) {
    throw new UiConfigError(
      `The page has no #${JOBS_UI_CONFIG_ELEMENT_ID} element: it was not served by jobsUi().`,
    );
  }
  let parsed: JsonValue;
  try {
    parsed = parseJson(element.textContent ?? "");
  } catch {
    throw new UiConfigError("The UI configuration is not valid JSON.");
  }
  return parseUiConfig(parsed);
}
