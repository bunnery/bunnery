/** The words of the core password pages, one catalogue per page. */
import { defineMessages } from "../../kit/i18n/define";

export const signInText = defineMessages("auth.signIn", {
  /** The sign-in page's heading. */
  title: "Sign in",
  /** Its submit button. */
  submit: "Sign in",
  /** The checkbox that keeps the session after the browser closes. */
  remember: "Keep me signed in",
  /** The link to the page that sends a reset link. */
  forgot: "Forgot password?",
  /** The line under the form; the `link` tag is the link to the sign-up page. */
  noAccount: "No account? <link>Create one</link>",
  /** The button shown when the account's e-mail is not confirmed yet; it sends the link again. */
  notVerified: "Send the confirmation link again",
  /** The heading shown to someone already signed in; `email` is their address. */
  signedInAs: "Signed in as {email}",
  /** The sentence under that heading. */
  signedInBody:
    "Continue to the page you were going to, or sign in with another account.",
  /** The button that goes on to the page they were going to. */
  continue: "Continue",
  /** The button that signs out, to sign in with another account. */
  another: "Use another account",
  /** Announced after signing in, while the browser goes on. */
  goingOn: "You're signed in. Taking you on…",
});

export const signUpText = defineMessages("auth.signUp", {
  /** The sign-up page's heading. */
  title: "Create your account",
  /** Its submit button. */
  submit: "Create account",
  /** The line under the form; the `link` tag is the link to the sign-in page. */
  haveAccount: "Already have an account? <link>Sign in</link>",
  /** The link to sign in, shown with the message that the address is already in use. */
  signIn: "Sign in",
  /** The label of the username field. */
  usernameLabel: "Username",
  /** Its placeholder: an example username. */
  usernamePlaceholder: "jane_doe",
  /** Shown under it when it is left empty. */
  usernameRequired: "Choose a username.",
  /** Shown under it when the username is in use. */
  usernameTaken: "That username is taken. Try another.",
  /** The heading shown when the app takes no sign-ups. */
  unavailableTitle: "Sign-up is closed",
  /** The sentence under that heading. */
  unavailableBody:
    "This app doesn't take new accounts here. Sign in if you have one.",
});

export const checkEmailText = defineMessages("auth.checkEmail", {
  /** The heading of the page shown after a link was e-mailed. */
  title: "Check your e-mail",
  /** Its sentence after sign-up; `email` is the address the link went to. */
  signUp: "Check {email} for a link to finish signing up.",
  /** Its sentence after a reset link was asked for; worded so it never says whether the account exists. */
  reset:
    "If an account uses {email}, we've sent it a link to reset the password.",
  /** Its sentence after a confirmation link was sent again; `email` is the address. */
  verify: "Check {email} for a link to confirm your address.",
  /** Its sentence after a sign-in link was asked for; `email` is the address. */
  magicLink:
    "If {email} can sign in here, we've sent it a link that signs you in.",
  /** Its sentence when the page does not know which e-mail was sent. */
  general: "Check your inbox for the link we sent.",
  /** The hint above the button that sends the link again. */
  notArrived:
    "Not there after a minute? Check your spam folder, or send it again.",
  /** The link back to the sign-in page. */
  backToSignIn: "Back to sign in",
});

export const forgotText = defineMessages("auth.forgot", {
  /** The heading of the page that asks for a reset link. */
  title: "Reset your password",
  /** Its sentence, saying what will happen. */
  intro:
    "Enter your account's e-mail address and we'll send you a link to set a new password.",
  /** Its submit button. */
  submit: "Send reset link",
  /** The line under the form; the `link` tag is the link to the sign-in page. */
  backToSignIn: "Remembered it? <link>Sign in</link>",
  /** The heading shown when the app sends no reset e-mails. */
  unavailableTitle: "Password reset is unavailable",
  /** The sentence under that heading. */
  unavailableBody:
    "This app can't send reset links. Contact its support to get back in.",
});

export const resetText = defineMessages("auth.reset", {
  /** The heading of the page that sets a new password from an e-mailed link. */
  title: "Set a new password",
  /** Its submit button. */
  submit: "Set new password",
  /** Shown once the password was changed. */
  done: "Password changed. Sign in with your new password.",
  /** Shown when the page was opened without the link's token. */
  noToken:
    "This page needs the link from your e-mail. Ask for a new one if it has expired.",
  /** The link to the page that sends a new reset link. */
  askAgain: "Ask for a new link",
  /** The link to the sign-in page after it was changed. */
  signIn: "Sign in",
});

export const verifyText = defineMessages("auth.verify", {
  /** The heading of the page an e-mail confirmation link opens. */
  title: "Confirm your e-mail",
  /** Shown once the address is confirmed. */
  confirmed: "Your e-mail address is confirmed.",
  /** The button that goes on after it was confirmed. */
  continue: "Continue",
  /** Shown when the link failed, above the field that asks for a new one. */
  failedIntro: "Enter your e-mail address and we'll send a new link.",
  /** The button that sends a new link. */
  submit: "Send a new link",
  /** The link to the sign-in page. */
  signIn: "Sign in",
});

export const signOutText = defineMessages("auth.signOut", {
  /** The sign-out page's heading. */
  title: "Sign out",
  /** Its question, asked before signing out, so a link alone signs nobody out. */
  intro: "Sign out of this device?",
  /** Its button, which signs out. */
  submit: "Sign out",
  /** Shown once signed out. */
  done: "You're signed out.",
  /** Shown instead of the question to a visitor who is not signed in. */
  notSignedIn: "You're not signed in on this device.",
  /** Read by a screen reader while the page checks whether anyone is signed in. */
  checking: "Checking whether you're signed in",
  /** The link to sign in again, after signing out. */
  signIn: "Sign in again",
});

export const problemText = defineMessages("auth.problem", {
  /** The heading of the page better-auth sends a failed sign-in to. */
  title: "Sign-in didn't finish",
  /** Its sentence for any failure, saying what to do next. */
  intro:
    "Start again from the sign-in page. If it keeps happening, contact the app's support.",
  /** The line naming better-auth's error code, for the app's support; `code` is that code. */
  codeIs: "Error code: {code}",
  /** The link to the sign-in page. */
  signIn: "Go to sign in",
  /** better-auth's code for a social sign-in finished in another tab, or too late. */
  state_mismatch:
    "The sign-in took too long or was started in another tab. Start again.",
  /** better-auth's code for a social sign-in that took too long. */
  please_restart_the_process: "The sign-in took too long. Start again.",
  /** better-auth's code for a social account that is not linked to the person's account. */
  account_not_linked:
    "That account isn't linked to yours yet. Sign in the way you did before, then link it from your account page.",
  /** better-auth's code for a social account whose e-mail address is not the account's. */
  email_doesnt_match:
    "That account uses a different e-mail address. Sign in with the one you used before.",
  /** better-auth's code for a social account it could not link. */
  unable_to_link_account: "That account couldn't be linked. Try again.",
  /** better-auth's code for its own failure. */
  internal_server_error: "The sign-in service had a problem. Try again.",
});
