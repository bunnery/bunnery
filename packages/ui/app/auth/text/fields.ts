/** The words of the fields every password page shares: e-mail, password, name. */
import { defineMessages } from "../../kit/i18n/define";

export const fieldText = defineMessages("auth.fields", {
  /** The label of the e-mail field. */
  emailLabel: "E-mail",
  /** The e-mail field's placeholder: an example address. */
  emailPlaceholder: "you@example.com",
  /** Shown under the e-mail field when it is left empty. */
  emailRequired: "Enter your e-mail address.",
  /** Shown under the e-mail field when the address cannot be read. */
  emailInvalid: "Enter an e-mail address like you@example.com.",
  /** The label of the sign-in field that takes an e-mail address or a username. */
  identifierLabel: "E-mail or username",
  /** That field's placeholder: an example of each. */
  identifierPlaceholder: "you@example.com or jane_doe",
  /** Shown under that field when it is left empty. */
  identifierRequired: "Enter your e-mail address or username.",
  /** The label of the sign-in page's password field. */
  passwordLabel: "Password",
  /** That field's placeholder. */
  passwordPlaceholder: "Your password",
  /** Shown under a password field when it is left empty. */
  passwordRequired: "Enter your password.",
  /** The label of the field for a new password. */
  newPasswordLabel: "New password",
  /** That field's placeholder; `min` is the app's minimum length. */
  newPasswordPlaceholder:
    "At least {min, plural, one {# character} other {# characters}}",
  /** The hint under that field; `min` is the app's minimum length. */
  newPasswordHint:
    "Use {min, plural, one {# character} other {# characters}} or more.",
  /** Shown under a new password under the minimum; `min` is the app's minimum length. */
  passwordTooShort:
    "Use at least {min, plural, one {# character} other {# characters}}.",
  /** Shown under a new password over the maximum; `max` is the app's maximum length. */
  passwordTooLong:
    "Use at most {max, plural, one {# character} other {# characters}}.",
  /** The label of the field that repeats a new password. */
  confirmLabel: "Confirm password",
  /** That field's placeholder. */
  confirmPlaceholder: "The same password again",
  /** Shown under that field when it is left empty. */
  confirmRequired: "Enter the password again.",
  /** Shown under that field when it differs from the new password. */
  confirmMismatch: "The two passwords don't match.",
  /** The label of the sign-up page's name field. */
  nameLabel: "Name",
  /** The name field's placeholder: an example name. */
  namePlaceholder: "Jane Doe",
  /** Shown under the name field when it is left empty. */
  nameRequired: "Enter your name.",
  /** The empty first option of a select field. */
  choose: "Choose an option",
});
