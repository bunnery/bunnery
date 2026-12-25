/** The API reference screen's words (`ApiReference.tsx`, loaded on demand). */
import { defineMessages } from "../../kit/i18n";

/** The API reference screen's messages. */
export const API_REFERENCE_TEXT = defineMessages("security.apiReference", {
  /** The spinner's label while the document loads. */
  loading: "Loading the OpenAPI document",
  /** The error's title when the document did not load. */
  failed: "Could not load the OpenAPI document",
});
