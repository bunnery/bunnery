/**
 * The step-up page's wording and what each of the handler's answers leads
 * to (#937): plain words for every state, the handler's problem `code`s
 * mapped to the same form again, back to the password, or the end. The
 * security UI's `/step-up` and the sign-in pages' `/confirm` share it.
 */
import { defineMessages, getText } from "../i18n";
import { StepUpFailure } from "./handler";

/** The step-up page's messages. */
export const STEP_UP_TEXT = defineMessages("kit.stepUp", {
  /** The page's heading, in every state, and its window's title (before the UI's). */
  title: "Confirm it's you",
  /** The spinner's label while the page reads who is signed in. */
  checking: "Checking who is signed in…",
  /** The password form's introduction when a code follows. */
  intro:
    "This change needs you to confirm it's you. Enter your password, then a code from your authenticator app.",
  /** The password form's introduction when the password is enough. */
  introPasswordOnly:
    "This change needs you to confirm it's you. Enter your password.",
  /** Who is signed in; `email` is their address. */
  signedInAs: "Signed in as <strong>{email}</strong>.",
  /** The password field's label. */
  password: "Password",
  /** The password field's placeholder. */
  passwordPlaceholder: "Your password",
  /** The password form's submit button. */
  continue: "Continue",
  /** The code form's introduction. */
  codePrompt: "Enter the 6-digit code from your authenticator app.",
  /** The code field's label. */
  code: "Authenticator code",
  /** The code form's submit button. */
  confirm: "Confirm",
  /** The button that goes back to the password form. */
  startAgainButton: "Start again",
  /** The button that closes the window without confirming. */
  cancel: "Cancel",
  /** On a page opened in place of another (not a popup): the button that goes back to it without confirming. */
  back: "Go back",
  /** The button that reads who is signed in again. */
  tryAgain: "Try again",
  /** The button that closes the window once nothing more can be done. */
  close: "Close window",
  /** After a wrong password. */
  wrongPassword: "That password isn't right. Try again.",
  /** After a wrong or expired code. */
  wrongCode: "That code isn't right, or it has expired. Enter the current one.",
  /** After the challenge expired or ran out of tries. */
  startAgain:
    "That took too long, or there were too many tries. Enter your password again.",
  /** After too many wrong codes. */
  locked:
    "Too many wrong codes, so your account is locked for a while. Try again later.",
  /** When this browser has no session. */
  noSession:
    "You're no longer signed in in this browser. Sign in again in the main window, then retry the change.",
  /** On a page opened in place of another (not a popup), when this browser has no session. */
  noSessionInline: "You're no longer signed in. Sign in again to go on.",
  /** When the account has no second factor. */
  noSecondFactor:
    "Your account has no authenticator app set up, so it can't confirm this change.",
  /** When the confirmation belongs to another account. */
  differentUser: "This confirmation belongs to another account. Start again.",
  /** When the server could not be reached. */
  unreachable:
    "Couldn't reach the server. Check your connection and try again.",
  /** After a server error. */
  serverError:
    "Something went wrong on the server. Wait a moment, then try again.",
  /** Once confirmed, before the window closes. */
  confirmed: "Confirmed. This window closes now.",
  /** Once confirmed, when no window opened this one. */
  confirmedNoOpener:
    "Confirmed. You can close this window and go back to the change.",
  /** After too many tries, with a wait in minutes; `minutes` is how many (a minute when the server said none). */
  tooManyMinutes:
    "Too many tries. {minutes, plural, =1 {Wait a minute, then try again.} other {Wait # minutes, then try again.}}",
  /** After too many tries, with a wait under a minute; `seconds` is how many. */
  tooManySeconds:
    "Too many tries. {seconds, plural, one {Wait # second, then try again.} other {Wait # seconds, then try again.}}",
  /** A refusal the page has no words of its own for; `hasCode` is `yes` when the server named its `code`, else `status` is the HTTP status. */
  refused:
    "The server refused this confirmation ({hasCode, select, yes {{code}} other {status {status}}}). Close this window and try the change again.",
});

/** "Too many tries. Wait …, then try again.", from `Retry-After`. */
export function tooManyRequests(seconds: number | null): string {
  const t = getText(STEP_UP_TEXT);
  if (seconds !== null && seconds > 0 && seconds < 60) {
    return t("tooManySeconds", { seconds });
  }
  const minutes =
    seconds === null || seconds <= 0 ? 1 : Math.ceil(seconds / 60);
  return t("tooManyMinutes", { minutes });
}

/** A refusal this page has no words of its own for: the handler's code, plainly. */
function refusedWords(failure: StepUpFailure): string {
  return getText(STEP_UP_TEXT)("refused", {
    hasCode: failure.code === null ? "no" : "yes",
    code: failure.code ?? "",
    status: failure.status,
  });
}

/** What a failed call leads to: the same form with a message, back to the password, or the end. */
export type Outcome =
  | {
      /** Show the same form again. */
      to: "stay";
      /** Why. */
      message: string;
    }
  | {
      /** Back to the password form. */
      to: "password";
      /** Why. */
      message: string;
    }
  | {
      /** It cannot be completed here (`ok: false`). */
      to: "ended";
      /** Why. */
      message: string;
    };

/** Maps a failure of `POST /password` or `POST /totp` to what the page does next. */
export function outcomeOf(failure: unknown): Outcome {
  const t = getText(STEP_UP_TEXT);
  if (!(failure instanceof StepUpFailure)) {
    return { to: "stay", message: t("unreachable") };
  }
  if (failure.status === 0) {
    return { to: "stay", message: t("unreachable") };
  }
  // A failure the handler did not map (5xx) reaches the app's own error
  // handlers: no problem body is assumed, only the status.
  if (failure.status >= 500) {
    return { to: "stay", message: t("serverError") };
  }
  switch (failure.code) {
    case "INVALID_CREDENTIALS":
      return { to: "stay", message: t("wrongPassword") };
    case "INVALID_CODE":
      return { to: "stay", message: t("wrongCode") };
    case "CHALLENGE_EXPIRED":
    case "TOO_MANY_ATTEMPTS":
      return { to: "password", message: t("startAgain") };
    case "DIFFERENT_USER":
      return { to: "password", message: t("differentUser") };
    case "ACCOUNT_LOCKED":
      return { to: "stay", message: t("locked") };
    case "TOO_MANY_REQUESTS":
      return {
        to: "stay",
        message: tooManyRequests(failure.retryAfterSeconds),
      };
    case "UNAUTHORIZED":
      return { to: "ended", message: t("noSession") };
    case "SECOND_FACTOR_NOT_SET_UP":
      return { to: "ended", message: t("noSecondFactor") };
    default:
      if (failure.status === 429) {
        return {
          to: "stay",
          message: tooManyRequests(failure.retryAfterSeconds),
        };
      }
      return { to: "stay", message: refusedWords(failure) };
  }
}

/** The code as typed, spaces taken out (an app may show `123 456`). */
export function codeOf(typed: string): string {
  return typed.replace(/\s+/g, "");
}
