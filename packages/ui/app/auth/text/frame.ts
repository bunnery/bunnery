/** The words of the pages' frame: the brand link, the page title, and the states every page can fall into. */
import { defineMessages } from "../../kit/i18n/define";

export const frameText = defineMessages("auth.frame", {
  /** The brand link's name, for a logo with no text. */
  home: "{name} home page",
  /** The heading of the page shown for an address that is not one of the sign-in pages. */
  notFoundTitle: "Page not found",
  /** The sentence under that heading, saying what to do next. */
  notFoundBody:
    "This address isn't one of the sign-in pages. Check the link, or go to the sign-in page.",
  /** The link from the not-found page to the sign-in page. */
  goToSignIn: "Go to sign in",
  /** The heading shown when a page failed while it was drawn. */
  crashTitle: "This page stopped working",
  /** The sentence under that heading, saying what to do next. */
  crashBody:
    "Something went wrong while showing it. Try again, or reload the page.",
  /** The button that draws the failed page again. */
  tryAgain: "Try again",
  /** The heading shown inside a host's page when the pages' settings could not be read. */
  configFailedTitle: "The sign-in pages couldn't load",
  /** The sentence under it, saying what to do next. */
  configFailedBody:
    "Their settings didn't arrive. Check your connection and try again.",
  /** Read by a screen reader while a page loads; never shown. */
  loading: "Loading",
});
