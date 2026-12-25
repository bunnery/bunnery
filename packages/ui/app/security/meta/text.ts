/** What the app shows while it loads what every screen needs (`MetaProvider.tsx`). */
import { defineMessages } from "../../kit/i18n";

/** The loading state's messages. */
export const META_TEXT = defineMessages("security.meta", {
  /** The spinner's label while the app reads the API's description, permissions and who is signed in. */
  loading: "Loading the security API",
});
