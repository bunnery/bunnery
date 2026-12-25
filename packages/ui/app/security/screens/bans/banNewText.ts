/** The manual ban form's messages (`/bans/new`). */
import { defineMessages } from "../../../kit/i18n";

/** The manual ban form's messages. */
export const BAN_NEW_TEXT = defineMessages("security.banNew", {
  /** The error when the form was opened from a link whose subject is not valid. */
  linkedInvalid: "The linked subject was not valid: enter it again.",
  /** The section's name on the no-access page. */
  section: "New ban",
  /** The error when the ban was not written and the API did not say why. */
  notWritten: "The ban was not written.",
  /** The breadcrumb's link back to the list. */
  bans: "Bans",
  /** The title once the ban is written. */
  written: "Ban written",
  /** The sentence once the ban is written; `<subject></subject>` is the subject as the list shows it, `scope` the scope's name. */
  bannedOn: "<subject></subject> is banned on {scope}.",
  /** The note showing an account id the operator typed, once; `typed` is what they typed, `key` the key the control plane keeps instead. */
  entered:
    "You typed <code>{typed}</code>: it is shown here once. The control plane keeps only its key, <code>{key}</code>.",
  /** The link to the written ban. */
  open: "Open the ban",
  /** The link back to the list. */
  back: "Back to the bans",
  /** The form's title; `scope` is the scope's name. */
  title: "New ban on {scope}",
  /** The form's card. */
  card: "The ban",
  /** The label of the choice of what kind of subject to ban. */
  subject: "Subject",
  /** The subject field's error when its value is not valid for its kind. */
  invalid: "Not valid.",
  /** The warning when the subject covers the operator's own address; `address` is that address, `scope` the scope's name. */
  ownAddress:
    "This covers your own address ({address}): banning it may lock you out of the services under {scope}.",
  /** The label of the choice of what the ban does. */
  action: "Action",
  /** The action that refuses the subject's requests. */
  ban: "Ban",
  /** The action that challenges the subject's requests. */
  challenge: "Challenge",
  /** The action that asks the subject's requests for a CAPTCHA token. */
  captcha: "Ask for a CAPTCHA token",
  /** The label of the choice of how long the ban lasts. */
  howLong: "How long",
  /** The duration of 1 hour. */
  duration1h: "1h",
  /** The duration of 24 hours. */
  duration24h: "24h",
  /** The duration of 7 days. */
  duration7d: "7d",
  /** The duration of 30 days. */
  duration30d: "30d",
  /** The ban without an end. */
  durationPermanent: "Until lifted",
  /** The reason field's label. */
  reason: "Reason (operators only)",
  /** The reason field's example. */
  reasonPlaceholder: "e.g. Credential stuffing from this range",
  /** The form's submit button. */
  submit: "Ban",
});

/** The ban form's subject fields: their labels and examples. */
export const BAN_FORM_TEXT = defineMessages("security.banForm", {
  /** The label of an address or range. */
  ip: "Address or range",
  /** The label of a user id the operator types. */
  user: "User id (keyed on save, never kept)",
  /** The label of an API key id the operator types. */
  apiKey: "API key id (keyed on save, never kept)",
  /** The label of a user's key as the API reports it. */
  userHash: "User key (as the API reports it)",
  /** The label of an API key's key as the API reports it. */
  apiKeyHash: "API key key (as the API reports it)",
  /** The example of an address or range. */
  ipPlaceholder: "e.g. 203.0.113.7 or 198.51.100.0/24",
  /** The example of a user id. */
  userPlaceholder: "e.g. user_42",
  /** The example of an API key id. */
  apiKeyPlaceholder: "e.g. checkout-backend",
  /** The example of a key the API reports: 32 hexadecimal digits. */
  hashPlaceholder: "e.g. 9f86d081884c7d659a2feaa0c55ad015",
});
