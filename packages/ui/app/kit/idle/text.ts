/**
 * The idle timeout's words, in every UI that has it (the security console,
 * the idle mount and embed): the warning popup, the lock screen and the
 * signed-out and checking screens. Four of them are what the older
 * `idleText` option sets (`signedOut`, `coveredTitle`, `warningTitle`,
 * `lockTitle`), with the same placeholders: `{app}`, the UI's name, and
 * `{duration}`, the timeout in words, so a sentence given there moves here
 * word for word.
 */
import { defineMessages } from "../i18n/define";

/** See the module's description. */
export const IDLE_TEXT = defineMessages("kit.idle", {
  /** The signed-out screen's sentence after a sign-out for inactivity. `{app}` is the UI's name ("This page" when it has none), `{duration}` the timeout in words. */
  signedOut:
    "{app} signed you out after {duration} without activity. Sign in again to carry on.",
  /** The same, when the page has not yet seen how long the timeout is. `{app}` is the UI's name ("This page" when it has none). */
  signedOutNoActivity:
    "{app} signed you out because there was no activity. Sign in again to carry on.",
  /** The signed-out screen's sentence after the person signed out (here or in another tab). */
  signedOutByPerson: "You signed out. Sign in again to carry on.",
  /** The signed-out screen's sentence when the UI gives no reason. */
  sessionEnded: "Your session ended. Sign in again to carry on.",
  /** The browser tab's title while the page is covered. */
  coveredTitle: "{app} is locked",
  /** The browser tab's title on the signed-out screen. */
  signedOutTabTitle: "Signed out",
  /** The warning popup's heading. `{app}` is the UI's name ("This page" when it has none). */
  warningTitle: "{app} is checking that you are still there",
  /** The lock screen's heading. */
  lockTitle: "{app} is locked",
  /** The UI's name when it has none. */
  thisPage: "This page",
  /** `{duration}` when the page has not yet seen the timeout. */
  aWhile: "a while",
  /** A number of hours, in a duration. */
  hours: "{count, plural, one {# hour} other {# hours}}",
  /** A number of minutes, in a duration. */
  minutes: "{count, plural, one {# minute} other {# minutes}}",
  /** A number of seconds, in a duration. */
  seconds: "{count, plural, one {# second} other {# seconds}}",
  /** What a screen reader hears of the countdown: `{time}` is a duration in words. */
  timeLeft: "{time} left.",
  /** The signed-out screen's heading. */
  signedOutHeading: "You are signed out",
  /** The button that goes to sign in again. */
  signInAgain: "Sign in again",
  /** Said while the server cannot be reached and the page keeps trying. */
  retrying: "Could not reach the server. Trying again.",
  /** Said while the sign-out is on its way. */
  signingYouOut: "Signing you out…",
  /** The checking screen's heading as the page first opens. */
  opening: "Opening {app}",
  /** The checking screen's heading later. */
  checkingTitle: "Checking your session",
  /** The checking screen's spinner. */
  checking: "Checking your session…",
  /** Under the lock screen's heading: who is signed in. */
  signedInAs: "Signed in as {who}",
  /** The lock screen's sentence. */
  keptAsLeft: "The page is kept as you left it. Unlock to carry on.",
  /** The lock screen's password field. */
  password: "Password",
  /** The password field's example. */
  passwordPlaceholder: "The password you sign in with",
  /** The lock screen's code field. */
  code: "Authenticator code",
  /** Said when the password field is empty. */
  passwordMissing: "Enter your password.",
  /** Said when the password is longer than the API takes. */
  passwordTooLong: "A password is at most {max} characters.",
  /** Said when the code field is empty. */
  codeMissing: "Enter the code your authenticator app shows.",
  /** Said when the code is not 6 to 8 digits. */
  codeFormat: "The code is 6 to 8 digits, such as 123456.",
  /** Said on the lock screen while the server cannot be reached. */
  unreachable:
    "Could not reach the server. Check your connection and try again.",
  /** Said after a wrong password or code: how many tries are left. */
  triesLeft:
    "{count, plural, one {That did not match. 1 try left: one more wrong try signs you out.} other {That did not match. # tries left.}}",
  /** The unlock button. */
  unlock: "Unlock",
  /** The unlock button while it is on its way. */
  unlocking: "Unlocking…",
  /** A sign-out button while the sign-out is on its way. */
  signingOut: "Signing out…",
  /** The lock screen's other button. */
  signOutInstead: "Sign out instead",
  /** The warning's sentence when the screen locks at the end. */
  lockWhenUp:
    "This screen will lock when the time is up. Your unsaved changes are kept.",
  /** The warning's sentence when the session ends at the end. */
  signOutWhenUp:
    "You will be signed out when the time is up, because there has been no activity.",
  /** The warning's sign-out button. */
  signOutNow: "Sign out now",
  /** The warning's button that keeps the session. */
  staySignedIn: "Stay signed in",
});
