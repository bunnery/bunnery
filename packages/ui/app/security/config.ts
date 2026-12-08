/** Reads the configuration `securityUi()` injected into the shell. */
import type { SecurityUiConfig } from "../../lib/security/browser/config.ts";
import { SECURITY_UI_CONFIG_ELEMENT_ID } from "../../lib/security/browser/config.ts";
import { DEFAULT_PAGE_SHELL, isUiShell } from "../../lib/kit/browser/mount.ts";
import { DEFAULT_UI_LAYOUT } from "../../lib/kit/browser/shared.ts";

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
  // No `stepUp` (an older server): no step-up page.
  return { ...config, shell, layout, stepUp: config.stepUp ?? null };
}
