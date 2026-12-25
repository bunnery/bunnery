/** The text shown while the jobs API's meta and permissions load, and when they fail. */
import { defineMessages } from "../../kit/i18n";

/** The bootstrap's messages. */
export const META_TEXT = defineMessages("jobs.meta", {
  /** The spinner's label while the jobs API's meta and permissions load. */
  loading: "Loading the jobs API",
  /** The error's heading when the API answered 401: the caller must sign in. */
  signInRequired: "Sign in required",
  /** The error's heading when the API answered 403: the caller may not use it. */
  accessDenied: "Access denied",
  /** The error's heading for any other failure to load the jobs API. */
  loadFailed: "The jobs API could not be loaded",
});
