/**
 * The step-up page's wording and what each of the handler's answers leads
 * to (#937): plain words for every state, the handler's problem `code`s
 * mapped to the same form again, back to the password, or the end.
 */
import { StepUpFailure } from "./handler";

/** The page's heading, in every state. */
export const STEP_UP_TITLE = "Confirm it's you";

/** "Wait …, then try again.", from `Retry-After`. */
function waitWords(seconds: number | null): string {
  if (seconds === null || seconds <= 0) return "Wait a minute, then try again.";
  if (seconds < 60) {
    return `Wait ${seconds} ${seconds === 1 ? "second" : "seconds"}, then try again.`;
  }
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1
    ? "Wait a minute, then try again."
    : `Wait ${minutes} minutes, then try again.`;
}

/** Wording for each state the handler can answer. */
export const STEP_UP_WORDS = {
  checking: "Checking who is signed in…",
  intro:
    "This change needs you to confirm it's you. Enter your password, then a code from your authenticator app.",
  introPasswordOnly:
    "This change needs you to confirm it's you. Enter your password.",
  codePrompt: "Enter the 6-digit code from your authenticator app.",
  wrongPassword: "That password isn't right. Try again.",
  wrongCode: "That code isn't right, or it has expired. Enter the current one.",
  startAgain:
    "That took too long, or there were too many tries. Enter your password again.",
  locked:
    "Too many wrong codes, so your account is locked for a while. Try again later.",
  noSession:
    "You're no longer signed in in this browser. Sign in again in the main window, then retry the change.",
  noSecondFactor:
    "Your account has no authenticator app set up, so it can't confirm this change.",
  differentUser: "This confirmation belongs to another account. Start again.",
  unreachable:
    "Couldn't reach the server. Check your connection and try again.",
  serverError:
    "Something went wrong on the server. Wait a moment, then try again.",
  confirmed: "Confirmed. This window closes now.",
  confirmedNoOpener:
    "Confirmed. You can close this window and go back to the change.",
} as const;

/** "Too many tries. Wait …", from `Retry-After`. */
export function tooManyRequests(seconds: number | null): string {
  return `Too many tries. ${waitWords(seconds)}`;
}

/** A refusal this page has no words of its own for: the handler's code, plainly. */
function refusedWords(failure: StepUpFailure): string {
  return `The server refused this confirmation (${failure.code ?? `status ${failure.status}`}). Close this window and try the change again.`;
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
  if (!(failure instanceof StepUpFailure)) {
    return { to: "stay", message: STEP_UP_WORDS.unreachable };
  }
  if (failure.status === 0) {
    return { to: "stay", message: STEP_UP_WORDS.unreachable };
  }
  // A failure the handler did not map (5xx) reaches the app's own error
  // handlers: no problem body is assumed, only the status.
  if (failure.status >= 500) {
    return { to: "stay", message: STEP_UP_WORDS.serverError };
  }
  switch (failure.code) {
    case "INVALID_CREDENTIALS":
      return { to: "stay", message: STEP_UP_WORDS.wrongPassword };
    case "INVALID_CODE":
      return { to: "stay", message: STEP_UP_WORDS.wrongCode };
    case "CHALLENGE_EXPIRED":
    case "TOO_MANY_ATTEMPTS":
      return { to: "password", message: STEP_UP_WORDS.startAgain };
    case "DIFFERENT_USER":
      return { to: "password", message: STEP_UP_WORDS.differentUser };
    case "ACCOUNT_LOCKED":
      return { to: "stay", message: STEP_UP_WORDS.locked };
    case "TOO_MANY_REQUESTS":
      return {
        to: "stay",
        message: tooManyRequests(failure.retryAfterSeconds),
      };
    case "UNAUTHORIZED":
      return { to: "ended", message: STEP_UP_WORDS.noSession };
    case "SECOND_FACTOR_NOT_SET_UP":
      return { to: "ended", message: STEP_UP_WORDS.noSecondFactor };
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
