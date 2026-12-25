/** What the page shows when the app cannot start (`boot.tsx`), before any language is loaded: English. */
import { defineMessages } from "../kit/i18n";

/** The start-up failures' messages. */
export const BOOT_TEXT = defineMessages("security.boot", {
  /** The page's configuration could not be read; `error` is why. */
  failed: "The security UI could not start: {error}",
  /** The step-up page's code could not be loaded; `error` is why. */
  stepUpFailed: "The step-up page could not load: {error}",
});
