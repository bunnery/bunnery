import type { JobsUiConfig } from "../../lib/jobs/browser/config.ts";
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

/** Whether a value is a plain object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Checks the fields the app relies on before its first request. It does not
 * re-validate everything the server resolved — only enough that a stale or
 * hand-edited shell fails with a message instead of a blank page.
 */
export function parseUiConfig(value: unknown): JobsUiConfig {
  if (!isRecord(value)) {
    throw new UiConfigError("The UI configuration is not an object.");
  }
  if (value.version !== 1) {
    throw new UiConfigError(
      `Unsupported UI configuration version ${JSON.stringify(value.version)} (expected 1).`,
    );
  }
  for (const key of ["title", "basePath", "assetsPath", "apiBase"] as const) {
    if (typeof value[key] !== "string") {
      throw new UiConfigError(
        `The UI configuration's "${key}" is not a string.`,
      );
    }
  }
  if (value.csrfHeader !== null && typeof value.csrfHeader !== "string") {
    throw new UiConfigError(
      `The UI configuration's "csrfHeader" must be a string or null.`,
    );
  }
  if (!isRecord(value.sections)) {
    throw new UiConfigError(`The UI configuration's "sections" is missing.`);
  }
  if (!["system", "light", "dark"].includes(String(value.theme))) {
    throw new UiConfigError(`The UI configuration's "theme" is not valid.`);
  }
  // Missing in a shell from before the option existed: off.
  // Missing in a shell from a host that mirrors the config without it (an
  // older @bunnery/common's docsRouter): the default layout.
  // A layout from before `density` (an older server, or a host mirroring the
  // config without it): compact, the default.
  const layout =
    value.layout === undefined
      ? DEFAULT_UI_LAYOUT
      : isRecord(value.layout) && value.layout.density === undefined
        ? { ...value.layout, density: DEFAULT_UI_LAYOUT.density }
        : value.layout;
  if (!isUiLayout(layout)) {
    throw new UiConfigError(
      `The UI configuration's "layout" must be { align, scope, maxWidth, density }.`,
    );
  }
  // Missing in a shell from before the option, or a mirrored config without
  // it (@bunnery/common's self-hosted docs viewer): the shell's frame.
  const shell = value.shell === undefined ? DEFAULT_PAGE_SHELL : value.shell;
  if (!isUiShell(shell)) {
    throw new UiConfigError(
      `The UI configuration's "shell" must be "full", "tabs" or "none".`,
    );
  }
  const unauthorized = value.unauthorized ?? null;
  if (unauthorized !== null && !isUiUnauthorized(unauthorized)) {
    throw new UiConfigError(
      `The UI configuration's "unauthorized" must be null or { redirectTo, returnParam, statuses }.`,
    );
  }
  // Missing in a shell from before the option: no brand.
  const brand = value.brand ?? null;
  if (!isResolvedUiBrandOrNull(brand)) {
    throw new UiConfigError(
      `The UI configuration's "brand" must be null or { name, logo?, logoDark?, homeUrl? }.`,
    );
  }
  // Missing in a shell from before the option: plain requests.
  const encryption = value.encryption ?? null;
  if (!isServedEncryptionOrNull(encryption)) {
    throw new UiConfigError(
      `The UI configuration's "encryption" must be null or { publicKeys, audience? }.`,
    );
  }
  return {
    ...value,
    layout,
    shell,
    unauthorized,
    brand,
    encryption,
  } as unknown as JobsUiConfig;
}

/** Reads the {@link JobsUiConfig} the server inlined as `<script type="application/json" id="bun-jobs-ui-config">`. */
export function readUiConfig(doc: Document = document): JobsUiConfig {
  const element = doc.getElementById(JOBS_UI_CONFIG_ELEMENT_ID);
  if (!element) {
    throw new UiConfigError(
      `The page has no #${JOBS_UI_CONFIG_ELEMENT_ID} element: it was not served by jobsUi().`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(element.textContent ?? "");
  } catch {
    throw new UiConfigError("The UI configuration is not valid JSON.");
  }
  return parseUiConfig(parsed);
}
