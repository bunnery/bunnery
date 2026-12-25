/** The words of the ways to sign in without a password: a link or a code by e-mail, a passkey, another service. */
import { defineMessages } from "../../kit/i18n/define";

export const methodsText = defineMessages("auth.methods", {
  /** The name of the group of other ways to sign in, for a screen reader. */
  label: "Other ways to sign in",
  /** The button that signs in with a passkey. */
  passkey: "Sign in with a passkey",
  /** The link to the page that e-mails a sign-in link. */
  magicLink: "E-mail me a sign-in link",
  /** The link to the page that e-mails a sign-in code. */
  emailCode: "E-mail me a sign-in code",
  /** Shown when the browser or the person cancelled the passkey prompt, or it timed out. */
  passkeyCancelled:
    "The passkey prompt was closed before it finished. Try again, or sign in another way.",
  /** Shown when this browser cannot use passkeys at all. */
  passkeyUnsupported: "This browser can't use passkeys. Sign in another way.",
  /** Announced while the browser goes to another service to sign in. */
  leaving: "Taking you to {provider}…",
});

export const magicLinkText = defineMessages("auth.magicLink", {
  /** The heading of the page that e-mails a sign-in link. */
  title: "Sign in with a link",
  /** Its sentence. */
  intro:
    "We'll e-mail you a link that signs you in. It works once, for a few minutes.",
  /** Its button. */
  submit: "E-mail me a link",
  /** The link back to the sign-in page. */
  back: "Sign in another way",
});

export const emailCodeText = defineMessages("auth.emailCode", {
  /** The heading of the page that signs in with a code sent by e-mail. */
  title: "Sign in with a code",
  /** Its sentence before the code is sent. */
  intro: "We'll e-mail you a 6-digit code that signs you in.",
  /** Its sentence once the code was sent; `email` is the address. */
  sent: "Enter the 6-digit code we sent to {email}.",
  /** The button that sends the code. */
  send: "E-mail me a code",
  /** The button that sends it again. */
  resend: "Send a new code",
  /** The label of the code field. */
  codeLabel: "Code",
  /** Shown under it when it is left empty or short. */
  codeRequired: "Enter the 6 digits.",
  /** The button that signs in with the code. */
  submit: "Sign in",
  /** The button that goes back to change the address. */
  changeEmail: "Use another address",
  /** The link back to the sign-in page. */
  back: "Sign in another way",
});
