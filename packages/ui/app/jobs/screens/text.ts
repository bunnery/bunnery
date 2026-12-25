/** The jobs UI's start and not-found pages. */
import { defineMessages } from "../../kit/i18n";

/** The not-found page's messages. */
export const NOT_FOUND_TEXT = defineMessages("jobs.notFound", {
  /** The page's heading. */
  title: "Page not found",
  /** The empty state's title. */
  emptyTitle: "There is nothing here",
  /** The empty state's description. */
  emptyDescription: "The page does not exist, or it is not available to you.",
  /** The link back to the start page. */
  home: "Go to the start page",
});

/** The start page's messages, when the caller may use no screen. */
export const START_TEXT = defineMessages("jobs.start", {
  /** The empty state's title. */
  nothingTitle: "Nothing to show",
  /** The empty state's description. */
  nothingDescription:
    "This API offers you no screens. Ask for access, or check the mount's sections.",
});
