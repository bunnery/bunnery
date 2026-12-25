/** The idle timeout's words of the security UI's own (`SecurityIdle.tsx`); the rest are the kit's. */
import { defineMessages } from "../../kit/i18n";

/** The idle timeout's messages. */
export const SESSION_TEXT = defineMessages("security.session", {
  /** Who is signed in, on the lock screen; `name` is the operator's name, `id` their id. */
  who: "{name} ({id})",
});
