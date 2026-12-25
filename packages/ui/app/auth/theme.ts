/** The kit's theme, bound to the sign-in pages' storage keys. */
import type { UiTheme } from "../../lib/kit/browser/shared.ts";
import { initialTheme as initialKitTheme } from "../kit/theme";

export { applyTheme } from "../kit/theme";

/** Where a scheme chosen in another of the app's UIs on this origin would be remembered. */
export const THEME_STORAGE_KEY = "bun-auth-ui:theme";

/** Where a served page remembers the language its reader chose. */
export const LOCALE_STORAGE_KEY = "bun-auth-ui:locale";

/** The scheme to start in: a remembered choice, else the option's. */
export function initialTheme(configured: UiTheme): UiTheme {
  return initialKitTheme(THEME_STORAGE_KEY, configured);
}
