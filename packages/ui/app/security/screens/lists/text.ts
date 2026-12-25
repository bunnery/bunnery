/** The lists screens' shared text: an entry's checks, and the parts both the list and the new-entry form show. */
import { defineMessages } from "../../../kit/i18n";

/** The problems an entry's checks report, by field (the new-entry form and the CSV import). */
export const LISTS_VALIDATE_TEXT = defineMessages("security.listsValidate", {
  /** A field left empty that must be filled. */
  required: "Required",
  /** The value of an IP entry does not read as an address or a range. */
  notIp: "Not an IP address or CIDR range",
  /** The value of an IP entry is a `/0` range. */
  zeroRange:
    "A /0 range covers every address of its family; use a request rule instead",
  /** The value of a user key entry is not a key. */
  notUserKey: "Not a user's key: 32 lower-case hex characters",
  /** The value of an API key's key entry is not a key. */
  notApiKeyKey: "Not an API key's key: 32 lower-case hex characters",
  /** The value of a user id entry is not an id. */
  notUserId: "Not a user id (1-256 characters, no spaces)",
  /** The value of an API key id entry is not an id. */
  notApiKeyId: "Not an API key id (1-256 characters, no spaces)",
  /** The value of a country entry is not a country code. */
  notCountry: "Not an ISO 3166-1 alpha-2 country code in upper case (KP)",
  /** The value of an ASN entry is not an autonomous system number. */
  notAsn: "Not an autonomous system number (0 to 4294967295)",
  /** The action allow chosen for a country. */
  countryAllow:
    "A whole country cannot be allowed (the policy refuses it): allow its addresses or ASNs instead",
  /** An allow entry's range is wider than the policy accepts; `bits` is the widest prefix length accepted. */
  allowTooWide: "An allow entry wider than /{bits} is refused",
  /** Override ticked on an entry whose action is not allow. */
  overrideAllowOnly: "Only an allow entry can override",
  /** More route prefixes than the policy accepts. */
  tooManyPaths: "At most 64 route prefixes",
  /** A route prefix not starting with a slash, or too long. */
  pathSlash: 'Each route prefix starts with "/"',
  /** The expiry is not a timestamp with its zone. */
  notTimestamp:
    'Not an ISO 8601 timestamp with its time zone ("2026-12-01T00:00:00Z")',
  /** The reason is too long; `max` is the most characters accepted. */
  reasonTooLong: "At most {max} characters",
  /** The mode is not one of the modes; `modes` lists them, separated by commas. */
  modeOneOf: "One of {modes}",
  /** The entry's subject (and paths) is already in the scope's lists. */
  alreadyListed: "Already listed in this scope",
});

/** The parts the lists screens share: an unsaved account entry's subject, and the save's echo of the account ids typed. */
export const LISTS_PARTS_TEXT = defineMessages("security.listsParts", {
  /** An unsaved account entry's kind, where its subject shows; `kind` is `user` or `apiKey`. */
  accountKind: "{kind, select, user {User id} other {API key id}}",
  /** Beside an unsaved account entry's kind: its id is never shown. */
  keyedWhenSaved: "(keyed when saved)",
  /** The echo's first line, after a save that keyed account ids. */
  savedAsKeys:
    "<strong>Saved as keys.</strong> The account ids you typed are shown this once: only their keys are stored.",
  /** One account in the echo; `kind` is `user` or `apiKey`, `typed` the id typed, `key` the key it became. */
  enteredItem:
    "{kind, select, user {User id} other {API key id}} <code>{typed}</code> → key <code>{key}</code>",
  /** The button closing the echo. */
  dismiss: "Dismiss",
});
