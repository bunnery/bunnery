/** Reads the configuration `securityUi()` injected into the shell. */
import type { SecurityUiConfig } from "../../lib/security/browser/config.ts";
import { SECURITY_UI_CONFIG_ELEMENT_ID } from "../../lib/security/browser/config.ts";
import { DEFAULT_PAGE_SHELL, isUiShell } from "../../lib/kit/browser/mount.ts";
import { DEFAULT_UI_LAYOUT } from "../../lib/kit/browser/shared.ts";
import { isServedEncryptionOrNull } from "../kit/servedEncryption";
import { isResolvedUiBrandOrNull } from "../../lib/kit/browser/brand.ts";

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
  const config = JSON.parse(element.textContent ?? "") as SecurityUiConfig;
  if (config?.version !== 1) {
    throw new Error("the page's configuration is not version 1");
  }
  const shell: unknown =
    config.shell === undefined ? DEFAULT_PAGE_SHELL : config.shell;
  if (!isUiShell(shell)) {
    throw new Error(
      `the page's configuration's "shell" must be "full", "tabs" or "none"`,
    );
  }
  // A layout from before `density` (an older server): compact, the default.
  const layout = {
    ...config.layout,
    density: config.layout?.density ?? DEFAULT_UI_LAYOUT.density,
  };
  // No `brand` (an older server): none.
  const brand: unknown = config.brand ?? null;
  if (!isResolvedUiBrandOrNull(brand)) {
    throw new Error(
      `the page's configuration's "brand" must be null or { name, logo?, logoDark?, homeUrl? }`,
    );
  }
  // No `encryption` (an older server): plain requests.
  const encryption: unknown = config.encryption ?? null;
  if (!isServedEncryptionOrNull(encryption)) {
    throw new Error(
      `the page's configuration's "encryption" must be null or { publicKeys, audience? }`,
    );
  }
  // No `stepUp` (an older server): no step-up page.
  return {
    ...config,
    shell,
    layout,
    brand,
    encryption,
    stepUp: config.stepUp ?? null,
  };
}
