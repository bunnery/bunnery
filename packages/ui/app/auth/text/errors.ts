/**
 * What the pages say for each answer better-auth (or a request defence in
 * front of it) can give: one key per error code, worded so the person knows
 * what to do, and saying no more about an account than the answer did.
 */
import { defineMessages } from "../../kit/i18n/define";

export const errorText = defineMessages("auth.errors", {
  /** Shown for an answer the pages have no words of their own for. */
  unknown: "Something went wrong. Try again.",
  /** Shown when the request never reached the sign-in service (offline, or the server is down). */
  network:
    "The sign-in service couldn't be reached. Check your connection and try again.",
  /** Shown for a 429 answer that says when to try again; `seconds` counts down. */
  tooManyIn:
    "Too many attempts. Try again in {seconds, plural, one {# second} other {# seconds}}.",
  /** Shown for a 429 answer that does not say when to try again. */
  tooMany: "Too many attempts. Try again in a few minutes.",
  /** Shown when a request defence has paused sign-in for the account after repeated failures. */
  locked:
    "Sign-in is paused for this account after too many attempts. Try again later, or reset your password.",
  /** Shown when a request defence refused the request outright. */
  blocked:
    "This request was blocked. If you think it shouldn't be, contact the app's support.",
  /** Shown when the request needs the CAPTCHA check first, or it failed. */
  captcha: "Complete the check that you're a person, then try again.",
  /** Shown when better-auth refused the page's origin (its trusted origins leave it out). */
  originRefused:
    "This page isn't allowed to talk to the sign-in service. Open sign-in from the app's own address.",
  /** Shown for a 5xx answer from the sign-in service. */
  unavailable: "Sign-in is unavailable right now. Try again in a few minutes.",
  /** better-auth's code for a wrong e-mail and password pair; it never says which was wrong. */
  INVALID_EMAIL_OR_PASSWORD:
    "That e-mail and password don't match. Try again or reset your password.",
  /** The same for a username and password pair. */
  INVALID_USERNAME_OR_PASSWORD:
    "That username and password don't match. Try again or reset your password.",
  /** better-auth's code for an e-mail address it could not read. */
  INVALID_EMAIL: "Enter an e-mail address like you@example.com.",
  /** better-auth's code for a wrong current password (when changing it, or confirming). */
  INVALID_PASSWORD: "That password isn't right. Try again.",
  /** better-auth's code for a new password under its minimum length. */
  PASSWORD_TOO_SHORT: "Use a longer password.",
  /** better-auth's code for a new password over its maximum length. */
  PASSWORD_TOO_LONG: "Use a shorter password.",
  /** better-auth's code at sign-up for an e-mail address already in use. */
  USER_ALREADY_EXISTS:
    "An account already uses this e-mail. Sign in or reset the password.",
  /** better-auth's code at sign-in for an account whose e-mail is not confirmed yet. */
  EMAIL_NOT_VERIFIED:
    "Confirm your e-mail address first: open the link we sent you, or send a new one.",
  /** better-auth's code for a link (reset, confirmation) that is not valid. */
  INVALID_TOKEN:
    "This link isn't valid any more. It may have been used already. Ask for a new one.",
  /** better-auth's code for a link that has expired. */
  TOKEN_EXPIRED: "This link has expired. Ask for a new one.",
  /** better-auth's code for a call made after the session ended. */
  SESSION_EXPIRED: "You've been signed out. Sign in again to go on.",
  /** better-auth's code for a confirmation asked again for a confirmed address. */
  EMAIL_ALREADY_VERIFIED: "This e-mail address is already confirmed.",
  /** better-auth's code when the app sends no confirmation e-mails. */
  VERIFICATION_EMAIL_NOT_ENABLED: "This app doesn't send confirmation e-mails.",
  /** better-auth's code when the account could not be stored. */
  FAILED_TO_CREATE_USER: "The account couldn't be created. Try again.",
  /** better-auth's code when the session could not be stored. */
  FAILED_TO_CREATE_SESSION: "You couldn't be signed in. Try again.",
  /** better-auth's code for a return address outside its trusted origins. */
  INVALID_CALLBACK_URL:
    "The address to go back to isn't one this app allows. Open sign-in from the app again.",
  /** The two-factor plugin's code for a wrong 6-digit code. */
  INVALID_CODE: "That code isn't right. Check it and try again.",
  /** Its code for a sent code that has expired. */
  OTP_HAS_EXPIRED: "That code has expired. Send a new one.",
  /** Its code after too many wrong tries of one sent code. */
  TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE: "Too many tries. Send a new code.",
  /** Its code for a wrong or used backup code. */
  INVALID_BACKUP_CODE: "That backup code isn't right, or it was used already.",
  /** Its code when the step after the password has expired. */
  INVALID_TWO_FACTOR_COOKIE: "This step took too long. Sign in again.",
  /** Its code for a way of confirming the app has turned off. */
  OTP_NOT_ENABLED: "This way of confirming isn't available. Choose another.",
  /** Its code when the account has no two-factor sign-in. */
  TWO_FACTOR_NOT_ENABLED: "Two-factor sign-in isn't on for this account.",
  /** Its code when an authenticator app is set up already. */
  TOTP_ALREADY_ENABLED: "An authenticator app is set up already.",
  /** The passkey plugin's code when no passkey of the account matches the one the browser offered. */
  PASSKEY_NOT_FOUND:
    "That passkey isn't one this account has. Sign in another way, then add it.",
  /** The organization plugin's code for answering an invitation from an account whose address is not confirmed. */
  EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION:
    "Confirm your e-mail address first, then answer the invitation.",
  /** better-auth's code for a change that needs a recent sign-in. */
  SESSION_NOT_FRESH: "For this change, sign in again first.",
  /** Its code for a password change on an account that signs in without one. */
  CREDENTIAL_ACCOUNT_NOT_FOUND: "This account signs in without a password.",
  /** Its code when the app does not let the e-mail address change. */
  EMAIL_CAN_NOT_BE_UPDATED: "The e-mail address can't be changed here.",
  /** Its code for unlinking the only way left to sign in. */
  FAILED_TO_UNLINK_LAST_ACCOUNT:
    "That's the only way you sign in, so it stays linked.",
  /** Its code for a service account that is linked already, here or to someone else. */
  SOCIAL_ACCOUNT_ALREADY_LINKED: "That account is linked already.",
  /** Its code when the passkey sign-in could not be checked, or its challenge expired. */
  AUTHENTICATION_FAILED: "The passkey sign-in didn't go through. Try again.",
});
