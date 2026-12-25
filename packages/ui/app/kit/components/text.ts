/**
 * The words of the kit's components that carry their own (the password
 * field's Show button, the divider's "or", a provider button's label), apart
 * from the components so each file exports components only.
 */
import { defineMessages } from "../i18n/define";

/** The button's words. */
export const passwordText = defineMessages("kit.password", {
  /** The visible word on the button that shows the password as text. */
  show: "Show",
  /** The visible word on the same button while the password shows. */
  hide: "Hide",
  /** That button's name for a screen reader, while the password is hidden. */
  showLabel: "Show password",
  /** That button's name for a screen reader, while the password shows. */
  hideLabel: "Hide password",
});

/** The word in the rule. */
export const dividerText = defineMessages("kit.divider", {
  /** The word in the rule between two ways to sign in. */
  or: "or",
});

/** The button's words. */
export const providerText = defineMessages("kit.provider", {
  /** A social sign-in button's words; `provider` is the provider's name, such as GitHub. */
  continueWith: "Continue with {provider}",
  /** The badge on the button for the way this browser last signed in. */
  lastUsed: "Last used",
});
