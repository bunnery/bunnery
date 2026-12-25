/** The frame's own screens: no access, not found, the sign-in-required view and the break-glass sign-in. */
import { defineMessages } from "../../kit/i18n";

/** The "No access" screen's messages. */
export const NO_ACCESS_TEXT = defineMessages("security.noAccess", {
  /** The screen's title. */
  title: "No access",
  /** When the operator may read no scope at all; `section` is the section's name. */
  noScope:
    "You may not read any scope, so {section} has nothing to show. Ask an owner for a role.",
  /** When the operator may not read the section on this scope; `section` is the section's name, `scope` the scope's ("Group payments"), `needs` the permission it needs. */
  notHere:
    "You may not see {section} in {scope}: it needs the {needs} permission there. Choose another scope, or ask an owner for a role.",
});

/** The "Not found" screen's messages. */
export const NOT_FOUND_TEXT = defineMessages("security.notFound", {
  /** The screen's title. */
  title: "Not found",
  /** What it says, with a link to the start page. */
  body: "There is no screen here. <link>Go to the analytics page</link>.",
});

/** The messages of the view shown when the app cannot load. */
export const SIGN_IN_TEXT = defineMessages("security.signIn", {
  /** The title after a `401`. */
  required: "Sign in required",
  /** The title after a `403`. */
  denied: "Access denied",
  /** The title after any other failure. */
  failed: "The security API could not be loaded",
  /** The link to the host's sign-in page. */
  signIn: "Sign in",
  /** The button that shows the break-glass sign-in. */
  breakGlass: "Break-glass sign-in",
});

/** The break-glass sign-in's messages. */
export const BREAK_GLASS_TEXT = defineMessages("security.breakGlass", {
  /** The form's heading. */
  title: "Break-glass sign-in",
  /** What the form is for. */
  intro:
    "For when the identity provider is down during an incident. Every use is recorded and alerted, and the session ends after 15 minutes.",
  /** The password field's label. */
  password: "Password",
  /** The password field's placeholder. */
  passwordPlaceholder: "The break-glass password",
  /** The code field's label. */
  code: "Authenticator code",
  /** The code field's placeholder: an example code. */
  codePlaceholder: "e.g. 492039",
  /** The submit button. */
  submit: "Sign in with break-glass",
  /** After too many failed attempts. */
  locked:
    "The break-glass account is locked after too many failed attempts. Try again in 15 minutes.",
  /** After a wrong password or code. */
  wrong: "The password or the code is wrong.",
  /** After any other failure. */
  failed: "The break-glass sign-in failed.",
});
