/**
 * The sign-in pages' HTML shell: the kit's (`lib/kit/shell.ts`) with their
 * config element.
 */
import type { UiAssets } from "../kit/assets";
import type { ShellRenderer } from "../kit/shell";
import type { AuthUiConfig } from "./browser/config";
import { createUiShellRenderer } from "../kit/shell";
import { AUTH_UI_CONFIG_ELEMENT_ID } from "./browser/config";

/**
 * Prepares the shell for a mount and a bundle, its configuration in the
 * `#bun-auth-ui-config` element. The returned function only splices a nonce
 * in.
 */
export function createShellRenderer(
  config: AuthUiConfig,
  assets: UiAssets,
): ShellRenderer {
  return createUiShellRenderer(AUTH_UI_CONFIG_ELEMENT_ID, config, assets);
}
