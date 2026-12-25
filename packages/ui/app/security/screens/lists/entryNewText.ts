/** The new-entry form's text (`/lists/new`): the form, its confirm, its saved page, and a pre-filling link's problems. */
import { defineMessages } from "../../../kit/i18n";

/** The new-entry form's messages. */
export const LIST_ENTRY_NEW_TEXT = defineMessages("security.listEntryNew", {
  /** What the no-access page names as the section the operator may not use. */
  noAccessSection: "adding a list entry",
  /** The spinner while the scope's policy loads. */
  loading: "Loading the policy",
  /** The error view's title when the scope's policy could not be read. */
  loadFailed: "Could not read the policy",
  /** The expiry chosen is already in the past. */
  alreadyPast: "Already past",
  /** The breadcrumb linking back to the lists. */
  lists: "Lists",
  /** The saved page's title. */
  savedTitle: "Entry added to the draft",
  /** The saved page's text; `scope` is the scope's label (`Global`, `Service checkout`). */
  savedBody:
    "The entry is in the draft of {scope}. It applies once the draft is published.",
  /** The saved page's link back to the lists. */
  backToLists: "Back to the lists",
  /** The form's title; `scope` is the scope's label (`Global`, `Service checkout`). */
  title: "Add a list entry: {scope}",
  /** The form's description, under its title. */
  description:
    "The entry goes into the scope's draft; nothing applies until the draft is published.",
  /** The conflict banner's title: another save went first. */
  conflictTitle: "The draft changed since you read it.",
  /** The conflict banner's text. */
  conflictDetail:
    "Reload it, then add the entry again: the form keeps what you wrote.",
  /** The conflict banner's button. */
  reload: "Reload",
  /** The form's card title. */
  entryCard: "The entry",
  /** The kind field's label. */
  kind: "Kind",
  /** The kind select's empty first choice. */
  chooseKind: "Choose a kind",
  /** The empty choice a select shows while nothing is chosen (a link's bad value cleared it). */
  choose: "Choose…",
  /** A kind choice: an address or a range. */
  kindIp: "IP address or CIDR range",
  /** A kind choice: a user's key, as the events and bans show it. */
  kindUserHash: "User key",
  /** A kind choice: a user id, stored only as its key once saved. */
  kindUser: "User id (keyed when saved)",
  /** A kind choice: an API key id's key. */
  kindApiKeyHash: "API key's key",
  /** A kind choice: an API key id, stored only as its key once saved. */
  kindApiKey: "API key id (keyed when saved)",
  /** A kind choice: a country. */
  kindCountry: "Country",
  /** A kind choice: an autonomous system number. */
  kindAsn: "ASN",
  /** The value field's label. */
  value: "Value",
  /** The value field's hint for a user id or an API key id. */
  valueHintAccount:
    "The control plane stores only its key, and shows this id back once, when the draft is saved.",
  /** The value field's hint for a user key or an API key's key. */
  valueHintKey: "32 lower-case hex characters, as the events and bans show it.",
  /** The value field's hint for a country. */
  valueHintCountry: "ISO 3166-1 alpha-2, upper case (KP).",
  /** The value field's hint for an ASN. */
  valueHintAsn: "An autonomous system number (13335).",
  /** The value field's hint for an address or range. */
  valueHintIp: "An IPv4 or IPv6 address, or a CIDR range.",
  /** The value field's example placeholder. */
  valuePlaceholder: "e.g. 203.0.113.0/24",
  /** The action field's label. */
  action: "Action",
  /** The action field's hint when the kind is a country. */
  actionHintCountry:
    "A whole country cannot be allowed (the policy refuses it): allow its addresses or ASNs instead.",
  /** The action field's hint otherwise; challenge, block and drop are the actions' names. */
  actionHint:
    "captcha asks for a CAPTCHA token on the request (a challenge until CAPTCHA providers are configured); challenge falls back to block until a challenge provider is configured; drop closes the connection with no answer.",
  /** The action select's empty first choice. */
  chooseAction: "Choose an action",
  /** The override checkbox's label. */
  override: "Override",
  /** The override checkbox's hint. */
  overrideHint: "Win over a block in the same scope.",
  /** The locked checkbox's label. */
  locked: "Locked",
  /** The locked checkbox's hint. */
  lockedHint: "Lower scopes cannot override it.",
  /** The paths field's label. */
  paths: "Paths",
  /** The paths field's hint. */
  pathsHint:
    "Route prefixes it applies to, separated by commas; every path when empty.",
  /** The paths field's example placeholder. */
  pathsPlaceholder: "/login, /api/auth",
  /** The expiry field's label. */
  expires: "Expires",
  /** The expiry field's hint. */
  expiresHint: "Never when empty.",
  /** The reason field's label. */
  reason: "Reason",
  /** The reason field's hint. */
  reasonHint: "For operators; never sent to the client.",
  /** The reason field's example placeholder. */
  reasonPlaceholder: "e.g. Partner's office range",
  /** The mode field's label. */
  mode: "Mode",
  /** The mode field's hint; dryRun and off are the modes' names. */
  modeHint: "dryRun records what it would do; off disables it.",
  /** The mode select's empty first choice. */
  chooseMode: "Choose a mode",
  /** The mode choice that leaves the mode at its default, enforce (the mode's name). */
  modeDefault: "enforce (default)",
  /** The link back to the lists without saving. */
  cancel: "Cancel",
  /** The form's submit button, and the confirm's button. */
  submit: "Add to the draft",
  /** The confirm's title; `scope` is the scope's label (`Global`, `Service checkout`). */
  confirmTitle: "Add this entry to the draft of {scope}?",
  /** The confirm's button while the draft is saved. */
  saving: "Saving…",
  /**
   * The confirm's summary of the entry. `<subject>` is the entry's subject,
   * `action` its action's name; `hasPaths` is `yes` when it applies to
   * `paths` alone (route prefixes separated by commas), `hasExpiry` is
   * `yes` when it stops applying at `expires` (an ISO 8601 timestamp).
   */
  summary:
    "<subject></subject>: <strong>{action}</strong>{hasPaths, select, yes { on {paths}} other {}}{hasExpiry, select, yes {, until {expires}} other {}}",
});

/** The problems of a link that pre-fills the new-entry form. */
export const LISTS_PREFILL_TEXT = defineMessages("security.listsPrefill", {
  /** The link named several subjects; `names` lists their parameters, separated by commas. */
  manySubjects: "The link named more than one subject ({names}): choose one",
  /** The link's subject value was not valid; `kind` is the parameter (`ip`, `country`, `asn`, `userHash`, `apiKeyHash`). */
  badValue:
    "The link's {kind, select, ip {IP address or CIDR range} country {country} asn {ASN} userHash {user key} other {API key's key}} was not valid: enter it again",
  /** The link asked to allow a country. */
  countryAllow: "A whole country cannot be allowed: choose another action",
  /** The link's action was not an action; allow, block, challenge and drop are the actions' names. */
  badAction: "The link's action was not one of allow, block, challenge, drop",
});
