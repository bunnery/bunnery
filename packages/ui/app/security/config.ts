/** Reads the configuration `securityUi()` injected into the shell. */
import type { JsonObject, JsonValue } from "@bunnery/contract";
import { parseJson } from "@bunnery/contract";
import type { SecurityUiConfig } from "../../lib/security/browser/config.ts";
import { SECURITY_UI_CONFIG_ELEMENT_ID } from "../../lib/security/browser/config.ts";
import { DEFAULT_PAGE_SHELL, isUiShell } from "../../lib/kit/browser/mount.ts";
import { DEFAULT_UI_LAYOUT } from "../../lib/kit/browser/shared.ts";
import { isServedEncryptionOrNull } from "../kit/servedEncryption";
import { isResolvedUiBrandOrNull } from "../../lib/kit/browser/brand.ts";

/** The fields of `value` when it is a JSON object (not an array), else `undefined`. */
function readFields(value: JsonValue | undefined): JsonObject | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value
    : undefined;
}

/** The fields `readUiConfig` checks, some with a default for an older shell. */
type CheckedFields = Pick<SecurityUiConfig, "shell" | "brand" | "encryption">;

/**
 * The configuration as the app reads it: the fields `readUiConfig` checked,
 * and the rest as the server resolved them.
 */
function configView(
  fields: JsonObject,
  checked: CheckedFields,
): SecurityUiConfig {
  // A layout from before `density` (an older server): compact, the default.
  const layout = readFields(fields.layout);
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the configuration securityUi() resolved and inlined; its server checked every field
  return {
    ...fields,
    ...checked,
    layout: {
      ...layout,
      density: layout?.density ?? DEFAULT_UI_LAYOUT.density,
    },
    // No `stepUp` (an older server): no step-up page.
    stepUp: fields.stepUp ?? null,
  } as SecurityUiConfig;
}

/**
 * The config in `doc`'s config element; throws when it is missing, not this
 * version, or its `shell` is not one (missing, from an older shell: the
 * shell's frame).
 */
export function readUiConfig(doc: Document = document): SecurityUiConfig {
  const element = doc.getElementById(SECURITY_UI_CONFIG_ELEMENT_ID);
  if (element === null) {
    throw new Error(
      `the page has no #${SECURITY_UI_CONFIG_ELEMENT_ID} element`,
    );
  }
  const fields = readFields(parseJson(element.textContent ?? ""));
  if (fields?.version !== 1) {
    throw new Error("the page's configuration is not version 1");
  }
  const shell = fields.shell === undefined ? DEFAULT_PAGE_SHELL : fields.shell;
  if (!isUiShell(shell)) {
    throw new Error(
      `the page's configuration's "shell" must be "full", "tabs" or "none"`,
    );
  }
  // No `brand` (an older server): none.
  const brand = fields.brand ?? null;
  if (!isResolvedUiBrandOrNull(brand)) {
    throw new Error(
      `the page's configuration's "brand" must be null or { name, logo?, logoDark?, homeUrl? }`,
    );
  }
  // No `encryption` (an older server): plain requests.
  const encryption = fields.encryption ?? null;
  if (!isServedEncryptionOrNull(encryption)) {
    throw new Error(
      `the page's configuration's "encryption" must be null or { publicKeys, audience? }`,
    );
  }
  return configView(fields, { shell, brand, encryption });
}
