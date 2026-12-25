/** The words of the two-factor pages: the prompt after a password, and the authenticator's setup. */
import { defineMessages } from "../../kit/i18n/define";

export const twoFactorText = defineMessages("auth.twoFactor", {
  /** The heading of the page that asks for the second step after the password. */
  title: "Confirm it's you",
  /** Its sentence when the code comes from an authenticator app. */
  totpIntro: "Enter the 6-digit code from your authenticator app.",
  /** Its sentence before a code is sent by e-mail or text. */
  otpIntro:
    "We'll send a 6-digit code to the e-mail address or phone on your account.",
  /** Its sentence once that code was sent. */
  otpSentIntro: "Enter the 6-digit code we sent you.",
  /** Its sentence for a backup code. */
  backupIntro:
    "Enter one of the backup codes you saved when you set up two-factor sign-in. Each works once.",
  /** The label of the field for a 6-digit code. */
  codeLabel: "Code",
  /** The label of the field for a backup code. */
  backupLabel: "Backup code",
  /** That field's placeholder: an example in the format better-auth makes. */
  backupPlaceholder: "abcde-12345",
  /** Shown under a code field left empty or short. */
  codeRequired: "Enter the 6 digits.",
  /** Shown under the backup code field when it is left empty. */
  backupRequired: "Enter a backup code.",
  /** The checkbox that skips this step on this device for a while (shown only when the app allows it). */
  trust: "Trust this device",
  /** The submit button. */
  submit: "Confirm",
  /** The button that sends a code by e-mail or text. */
  send: "Send code",
  /** The button that sends that code again. */
  resend: "Send a new code",
  /** The heading above the other ways to confirm. */
  otherWays: "Other ways to confirm",
  /** The switch to the authenticator app's code. */
  useTotp: "Use your authenticator app",
  /** The switch to a code sent by e-mail or text. */
  useOtp: "Send a code by e-mail or text",
  /** The switch to a backup code. */
  useBackup: "Use a backup code",
  /** The link back to the sign-in page, when the step has expired. */
  signInAgain: "Sign in again",
  /** Announced once the code is accepted, while the browser goes on. */
  goingOn: "Confirmed. Taking you on…",
});

export const twoFactorSetupText = defineMessages("auth.twoFactorSetup", {
  /** The heading of the authenticator setup page. */
  title: "Two-factor sign-in",
  /** Shown to a visitor who is not signed in. */
  signInFirst: "Sign in to set up two-factor sign-in.",
  /** The link to the sign-in page from there. */
  signIn: "Sign in",
  /** Read by a screen reader while the page checks the session. */
  checking: "Checking your account",
  /** The sentence while two-factor sign-in is off. */
  offIntro:
    "Add a second step to signing in: a 6-digit code from an authenticator app on your phone.",
  /** The sentence while it is on. */
  onIntro:
    "Two-factor sign-in is on. You'll be asked for a code from your authenticator app after your password.",
  /** The button that starts the setup. */
  start: "Set up an authenticator app",
  /** The button that makes new backup codes (the old ones stop working). */
  newCodes: "Make new backup codes",
  /** The button that turns two-factor sign-in off. */
  turnOff: "Turn off two-factor sign-in",
  /** The sentence above the password field, before any change. */
  passwordIntro: "Enter your password to go on.",
  /** The label of that password field. */
  passwordLabel: "Your password",
  /** Its placeholder. */
  passwordPlaceholder: "Your current password",
  /** Shown under it when it is left empty. */
  passwordRequired: "Enter your password.",
  /** The button that goes on after the password. */
  continue: "Continue",
  /** The button that goes back without a change. */
  cancel: "Cancel",
  /** The step's heading for the QR code. */
  scanTitle: "Scan this code with your authenticator app",
  /** The QR code's name for a screen reader. */
  qrLabel: "QR code for your authenticator app",
  /** The line above the key typed by hand. */
  manual: "Can't scan it? Enter this key in the app instead:",
  /** The label of the field for the first code. */
  firstCodeLabel: "The 6-digit code the app shows",
  /** Shown under it when it is left empty or short. */
  codeRequired: "Enter the 6 digits.",
  /** The button that checks the first code and turns two-factor sign-in on. */
  verify: "Turn on",
  /** The step's heading for the backup codes. */
  codesTitle: "Save your backup codes",
  /** Its sentence: what they are and that they show once. */
  codesIntro:
    "Each code signs you in once if you lose your phone. They won't be shown again, so keep them somewhere safe.",
  /** The backup code list's name for a screen reader. */
  codesLabel: "Backup codes",
  /** The button that copies the codes. */
  copy: "Copy codes",
  /** Announced once they were copied. */
  copied: "Copied",
  /** Announced when the clipboard refused them. */
  copyFailed: "Couldn't copy. Select them and copy by hand.",
  /** The button that downloads the codes as a text file. */
  download: "Download",
  /** The first line of that file; `name` is the app's name, or the page's address without one. */
  fileHeading: "Backup codes for {name}",
  /** The checkbox that confirms they were saved. */
  saved: "I've saved these codes",
  /** The button that leaves once they were saved. */
  done: "Done",
  /** Shown once two-factor sign-in was turned off. */
  turnedOff: "Two-factor sign-in is off.",
});
