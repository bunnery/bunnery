/**
 * The Partners screens' text: the partner clients, one client's
 * credentials, the client form, the gateway settings and the signature
 * base tool, each its own catalogue.
 */
import { defineMessages } from "../../../kit/i18n/define";

/** The clients list, and the words every Partners screen shares. */
export const PARTNERS_LIST_TEXT = defineMessages("security.partners.list", {
  /** The section's heading. */
  title: "Partners",
  /** Under the heading. */
  description:
    "The partners whose servers call this API: how each signs in, signs its calls and holds its tokens.",
  /** The button that opens the client form. */
  newClient: "New client",
  /** The link to the gateway settings. */
  settings: "Gateway settings",
  /** The link to the signature base tool. */
  tool: "Check a signature",
  /** The table's accessible name. */
  tableLabel: "Partner clients",
  /** The pager's accessible name. */
  pagerLabel: "Partner client pages",
  /** Column: the client's id and partner. */
  colClient: "Client",
  /** Column: how the client signs in. */
  colSignIn: "Signs in with",
  /** Column: how the client signs its calls. */
  colSigning: "Signs calls with",
  /** Column: how its tokens are bound. */
  colBinding: "Tokens bound to",
  /** Column, and a client's own page: when the client last made a call that verified (fetching a token does not count). */
  colLastCall: "Last call",
  /** Column: on or off. */
  colState: "State",
  /** An active client. */
  active: "Active",
  /** A client turned off. */
  inactive: "Off",
  /** The last call of a client that made none the analytics kept, over their 90 days. */
  notSeen: "Not seen in the last 90 days",
  /** The list while it loads. */
  loading: "Loading the partner clients",
  /** The list has no client. */
  emptyTitle: "No partner client yet.",
  /** What a client is, under the empty title. */
  emptyDescription:
    "A client is one partner server: its client id, its credentials, and the rules its calls must follow.",
  /** The list could not be read. */
  error: "The partner clients could not be read",
  /** The host has not configured partners. */
  off: "This control plane serves no partners: its <code>partners</code> option is not set.",
  /** The banner over the list when sealed secrets do not open. */
  unreadableTitle:
    "{count, plural, one {# signing secret does not open} other {# signing secrets do not open}}",
  /** What the banner asks. */
  unreadableBody:
    "Their calls are refused until the sealing key is back, or the secret is replaced. Open each client to issue a new one.",
  /** One unreadable secret in the banner. */
  unreadableItem: "{client}: key {keyId}, since {since}",
  /** Sign-in method: a client secret. */
  method_client_secret: "Client secret",
  /** Sign-in method: a signed JWT assertion. */
  method_private_key_jwt: "Signed assertion (key)",
  /** Sign-in method: a TLS client certificate. */
  method_tls_client_auth: "TLS certificate",
  /** Request signing: off. */
  signing_off: "Unsigned",
  /** Request signing: HMAC. */
  signing_hmac: "HMAC-SHA256 secret",
  /** Request signing: Ed25519. */
  signing_ed25519: "Ed25519 key",
  /** Token binding: none. */
  binding_none: "Nothing (bearer)",
  /** Token binding: the certificate. */
  binding_certificate: "Its certificate",
  /** Token binding: DPoP. */
  binding_dpop: "A DPoP key",
});

/** One client: its credentials and what may be done to them. */
export const PARTNERS_CLIENT_TEXT = defineMessages("security.partners.client", {
  /** The detail while it loads. */
  loading: "Loading the partner client",
  /** The detail could not be read. */
  error: "The partner client could not be read",
  /** The edit button. */
  edit: "Edit",
  /** The delete button. */
  remove: "Delete",
  /** The card of its rules. */
  rules: "Its rules",
  /** The partner's name. */
  partner: "Partner",
  /** Its sign-in method. */
  signIn: "Signs in with",
  /** Its request signing. */
  signing: "Signs calls with",
  /** The signature's tag. */
  tag: "Signature tag",
  /** The extra signed components. */
  components: "Also signs",
  /** Its token binding. */
  binding: "Tokens bound to",
  /** Since when the binding is enforced. */
  bindingSince: "Enforced since",
  /** Its address allowlist. */
  allowlist: "Addresses",
  /** An empty allowlist. */
  anyAddress: "Any address",
  /** Who changed it last. */
  changedBy: "Changed by",
  /** None given. */
  none: "None",
  /** The sign-in credentials' card. */
  signInCredentials: "Sign-in credentials",
  /** The signing credentials' card. */
  signingCredentials: "Signing credentials",
  /** The timeline's accessible name. */
  timeline: "When each credential is live",
  /** The "now" marker of the timeline. */
  now: "Now",
  /** A credential's key id column. */
  colKey: "Key id",
  /** A credential's validity column. */
  colLive: "Live",
  /** A credential's last use column: a call it signed, or a token request it authenticated. */
  colLastUsed: "Last used",
  /** The last use of a credential the analytics did not see, over their 90 days. */
  notUsed: "Not used in the last 90 days",
  /** A credential's state column. */
  colState: "State",
  /** The validity of a credential with no bounds. */
  always: "From its registration, with no end",
  /** The validity of a credential with both bounds. */
  range: "{from} to {to}",
  /** The validity of a credential live from its registration to an end. */
  until: "From its registration to {to}",
  /** The validity of a credential with a start and no end. */
  from: "From {from}, with no end",
  /** Under the timeline: what the dotted line marks. */
  scaleToday: "Dotted line: today",
  /** A credential live now. */
  live: "Live",
  /** A credential that starts later. */
  upcoming: "Starts later",
  /** A credential that has ended. */
  ended: "Ended",
  /** A sealed secret that does not open. */
  unreadable: "Does not open",
  /** The revoke action. */
  revoke: "Revoke",
  /** The issue-a-secret action. */
  issueSecret: "Issue a new secret",
  /** The register-a-key action. */
  registerKey: "Register a key",
  /** The register-a-certificate action. */
  registerCertificate: "Register a certificate",
  /** The overlap select. */
  overlap: "Keep the current ones live for",
  /** Its hint. */
  overlapHint:
    "The partner has this long to move to the new credential before the old ones stop working.",
  /** The overlap select's first option. */
  overlapChoose: "Choose how long",
  /** No overlap chosen. */
  overlapRequired: "Choose how long the current ones stay live.",
  /** An overlap choice. */
  overlapDays: "{days, plural, one {# day} other {# days}}",
  /** The reason field. */
  reason: "Reason",
  /** Its placeholder. */
  reasonPlaceholder: "e.g. Quarterly key rotation",
  /** Its hint. */
  reasonHint: "Kept in the audit log.",
  /** The reason is missing. */
  reasonRequired: "Say why, for the audit log (up to 500 characters).",
  /** The issue dialog's title. */
  issueTitle:
    "Issue a new {use, select, client {client secret} other {signing secret}}",
  /** What issuing does. */
  issueBody:
    "The new secret is shown once. The current ones stay live for the overlap you choose, then stop working.",
  /** The issue dialog's confirm button. */
  issueConfirm: "Issue the secret",
  /** While issuing. */
  issuing: "Issuing…",
  /** The secret's label once issued. */
  issuedLabel:
    "The new {use, select, client {client secret} other {signing secret}}",
  /** What to do with it. */
  issuedUse: "Give it to the partner over a channel you trust",
  /** The key dialog's title. */
  keyTitle:
    "Register a {use, select, assertion {sign-in key} other {signing key}}",
  /** The key field. */
  keyField: "Public key",
  /** Its hint. */
  keyHint: "An Ed25519 public key, as a JWK or a PEM. Never the private key.",
  /** The optional key id field. */
  keyId: "Key id (optional)",
  /** Its placeholder. */
  keyIdPlaceholder: "e.g. example-2026-q1",
  /** Its hint. */
  keyIdHint: "Left empty, the key's RFC 7638 thumbprint.",
  /** The key id's hint in the certificate dialog. */
  certificateKeyIdHint: "Left empty, the certificate's thumbprint.",
  /** The key dialog's confirm button. */
  keyConfirm: "Register the key",
  /** The certificate field. */
  certificateField: "Certificate",
  /** Its hint. */
  certificateHint: "The partner's client certificate, as PEM.",
  /** The preview button. */
  preview: "Read the certificate",
  /** While reading it. */
  previewing: "Reading…",
  /** The preview's thumbprint. */
  thumbprint: "Thumbprint",
  /** The preview's subject. */
  subject: "Subject",
  /** The preview's issuer. */
  issuer: "Issuer",
  /** The preview's validity. */
  validity: "Valid",
  /** The certificate dialog's confirm button. */
  certificateConfirm: "Register the certificate",
  /** While registering. */
  registering: "Registering…",
  /** The key field left empty. */
  keyRequired: "Paste the partner's public key.",
  /** A key that is neither an Ed25519 public JWK nor a public key PEM. */
  keyInvalid: "An Ed25519 public key, as a JWK or a PUBLIC KEY PEM.",
  /** A private key pasted in a key or certificate field; it is never sent. */
  pemPrivate: "That is a private key, and it was not sent.",
  /** The certificate field left empty. */
  certificateRequired: "Paste the partner's certificate.",
  /** Text that is not a PEM certificate. */
  certificateInvalid: "A certificate, as a CERTIFICATE PEM.",
  /** A key or certificate too long. */
  pemTooLong: "At most {max} characters.",
  /** A key id that breaks the rule. */
  keyIdInvalid: "1 to 64 letters, digits, _, . and -.",
  /** The revoke dialog's title. */
  revokeTitle: "Revoke secret {keyId}",
  /** What revoking does. */
  revokeBody:
    "It stops working at once. A client needs at least one live credential, so the last one cannot be revoked.",
  /** While revoking. */
  revoking: "Revoking…",
  /** The delete dialog's title. */
  removeTitle: "Delete client {id}",
  /** What deleting does. */
  removeBody: "Its calls are refused at once. Type its id to confirm.",
  /** The confirm-text label. */
  removeConfirmLabel: "Client id",
  /** While deleting. */
  removing: "Deleting…",
  /** The toast after a revoke. */
  revoked: "Secret {keyId} revoked",
  /** The toast after registering. */
  registered: "Key {keyId} registered",
  /** The toast after deleting. */
  removed: "Client {id} deleted",
  /** An action the API refused. */
  failed: "Not done: {reason}",
  /** Closes a dialog without acting. */
  cancel: "Cancel",
});

/** The client form, new or edited. */
export const PARTNERS_FORM_TEXT = defineMessages("security.partners.form", {
  /** The new form's title. */
  newTitle: "New partner client",
  /** The edit form's title. */
  editTitle: "Edit {id}",
  /** The form while the client loads. */
  loading: "Loading the client form",
  /** The client to edit could not be read. */
  error: "The partner client could not be read",
  /** The form's accessible name. */
  formLabel: "Partner client",
  /** The identity card. */
  identity: "Who it is",
  /** The client id field. */
  id: "Client id",
  /** Its placeholder. */
  idPlaceholder: "e.g. example-orders",
  /** Its hint. */
  idHint: "The OAuth client_id the partner sends: printable ASCII, no spaces.",
  /** The id is missing or wrong. */
  idInvalid: "1 to 256 printable characters, with no spaces.",
  /** The partner field. */
  partner: "Partner (optional)",
  /** Its placeholder. */
  partnerPlaceholder: "e.g. Example Ltd",
  /** The partner is too long. */
  partnerTooLong: "At most 256 characters.",
  /** The active checkbox. */
  active: "Active: its calls are accepted",
  /** The sign-in card. */
  signIn: "How it signs in",
  /** The method select. */
  method: "Method",
  /** The method select's first option. */
  methodChoose: "Choose a method",
  /** No method chosen. */
  methodRequired: "Choose how the client signs in.",
  /** The client-secret method's note. */
  secretNote: "A secret is made when you save, and shown once.",
  /** The assertion key field. */
  assertionKey: "Its public key (JWK)",
  /** The thumbprint field. */
  thumbprint: "Its certificate's thumbprint",
  /** Its hint. */
  thumbprintHint:
    "The SHA-256 thumbprint, 43 base64url characters. Or save first and register the certificate on the client's page.",
  /** A wrong thumbprint. */
  thumbprintInvalid: "43 base64url characters (letters, digits, - and _).",
  /** A JWK field's hint. */
  jwkHint:
    "An Ed25519 public key as a JWK. A PEM can be registered on the client's page.",
  /** A JWK that does not parse. */
  jwkInvalid:
    'An Ed25519 public JWK: kty "OKP", crv "Ed25519" and a 43-character x.',
  /** A JWK holding a private key. */
  jwkPrivate: "This holds a private key (d): give the public key alone.",
  /** The kept credentials' note. */
  kept: "{count, plural, one {Its # current credential is kept.} other {Its # current credentials are kept.}}",
  /** The signing card. */
  signingCard: "How it signs its calls",
  /** The algorithm select. */
  alg: "Signature",
  /** The HMAC note. */
  hmacNote: "A signing secret is made when you save, and shown once.",
  /** The signing key field. */
  signingKey: "Its signing key (JWK)",
  /** The tag field. */
  tag: "Tag (optional)",
  /** Its placeholder. */
  tagPlaceholder: "e.g. example-v1",
  /** A wrong tag. */
  tagInvalid: "At most 64 characters.",
  /** The components field. */
  components: "Also signs (optional)",
  /** Its placeholder. */
  componentsPlaceholder: "e.g. @authority, content-digest",
  /** Its hint. */
  componentsHint:
    "Header names and derived components, comma-separated, beyond the method, path and body every call signs.",
  /** A wrong component. */
  componentsInvalid:
    "Up to 16, each a lower-case header name or a derived component such as @authority; never @signature-params.",
  /** The token card. */
  tokens: "Its tokens",
  /** The binding select. */
  binding: "Bound to",
  /** Binding to the certificate needs the certificate method. */
  bindingNeedsCertificate:
    "Binding tokens to the certificate needs the TLS certificate sign-in method.",
  /** The allowlist field. */
  allowlist: "Addresses (optional)",
  /** Its hint. */
  allowlistHint: "One address or range a line. Empty: any address.",
  /** A wrong entry. */
  allowlistInvalid:
    "Line {line}: an address or a range such as 203.0.113.0/24.",
  /** A whole-family range. */
  allowlistWhole: "Line {line}: leave the list empty to allow any address.",
  /** Too many entries. */
  allowlistTooMany: "At most 1000 addresses and ranges.",
  /** The reason is missing. */
  reasonRequired: "Say why, for the audit log (up to 500 characters).",
  /** The save button, new. */
  create: "Create the client",
  /** The save button, edit. */
  save: "Save the client",
  /** While saving. */
  saving: "Saving…",
  /** The cancel link. */
  cancel: "Cancel",
  /** The secrets shown after saving. */
  issuedLabel:
    "The {use, select, client {client secret} other {signing secret}}",
  /** What to do with them. */
  issuedUse: "Give it to the partner over a channel you trust",
  /** The link after saving. */
  open: "Open client {id}",
  /** Someone saved it since. */
  conflict: "Someone changed this client since you opened it.",
  /** The reload button. */
  reload: "Reload",
  /** The toast after saving. */
  saved: "Client {id} saved",
});

/** The gateway settings. */
export const PARTNERS_SETTINGS_TEXT = defineMessages(
  "security.partners.settings",
  {
    /** The heading. */
    title: "Gateway settings",
    /** Under it. */
    description:
      "What every partner call is checked against: the API's public address, its proxies and where it reads a client certificate.",
    /** While loading. */
    loading: "Loading the gateway settings",
    /** Could not be read. */
    error: "The gateway settings could not be read",
    /** The form's accessible name. */
    formLabel: "Gateway settings",
    /** The address card. */
    address: "Its address",
    /** The public origin field. */
    publicOrigin: "Public origin",
    /** Its hint. */
    publicOriginHint:
      "The origin partners call and sign: scheme, host and port, no path.",
    /** A wrong origin. */
    publicOriginInvalid:
      "An origin such as https://api.example.com, with no path.",
    /** The token endpoint field. */
    tokenEndpoint: "Token endpoint (optional)",
    /** Its hint. */
    tokenEndpointHint:
      "The URL assertions are addressed to. Empty: the origin's /oauth/token.",
    /** A wrong endpoint. */
    tokenEndpointInvalid: "An http or https URL with no query or fragment.",
    /** The network card. */
    network: "Its network",
    /** The proxies field. */
    proxies: "Proxies (optional)",
    /** Its hint. */
    proxiesHint:
      "The proxies in front of the API, one address or range a line, at most 20.",
    /** A wrong proxy. */
    proxiesInvalid: "Line {line}: an address or a range such as 10.0.0.0/8.",
    /** Too many proxies. */
    proxiesTooMany: "At most 20 proxies.",
    /** The floor select. */
    floor: "Refuse weak clients",
    /** The floor select's first option. */
    floorChoose: "Choose when",
    /** Floor: production. */
    floor_production: "In production (the default)",
    /** Floor: always. */
    floor_always: "Always",
    /** Floor: off. */
    floor_off: "Never",
    /** Its hint. */
    floorHint:
      "A client whose tokens are bound to nothing and whose calls are unsigned is refused where this applies.",
    /** The certificate card. */
    certificate: "Client certificates",
    /** The source select. */
    source: "Read them from",
    /** The source's first option. */
    sourceChoose: "Choose a source",
    /** No source. */
    source_none: "Nowhere: no client certificates",
    /** A custom header. */
    source_header: "A header of my own",
    /** The header field. */
    header: "Header",
    /** Its placeholder. */
    headerPlaceholder: "e.g. x-client-cert",
    /** Its hint. */
    headerHint:
      "Lower case. The proxy puts the certificate there, URL-encoded PEM.",
    /** A wrong header. */
    headerInvalid: "A lower-case header name, 1 to 100 characters.",
    /** The header holds a thumbprint. */
    headerThumbprint: "It holds the thumbprint, not the certificate",
    /** The reason field. */
    reason: "Reason",
    /** Its placeholder. */
    reasonPlaceholder: "e.g. Moved behind a new proxy",
    /** The reason is missing. */
    reasonRequired: "Say why, for the audit log (up to 500 characters).",
    /** The save button. */
    save: "Save the settings",
    /** While saving. */
    saving: "Saving…",
    /** Saved. */
    saved: "Gateway settings saved",
    /** Waiting for a second operator. */
    approval: "Saved as an approval: a second operator has to approve it.",
    /** The approval link. */
    openApproval: "Open the approval",
    /** Someone saved since. */
    conflict: "Someone changed the settings since you opened them.",
    /** The reload button. */
    reload: "Reload",
    /** Turning the source off while clients use it. */
    inUse:
      "Clients still sign in with a certificate: {clients}. Move them first.",
    /** Not set yet. */
    unset:
      "Not set yet: partner calls are refused until the public origin is saved.",
  },
);

/** The signature base tool. */
export const PARTNERS_TOOL_TEXT = defineMessages("security.partners.tool", {
  /** The heading. */
  title: "Check a signature",
  /** Under it. */
  description:
    "Paste a signed call to see the signature base the gateway builds from it, the text its signature covers. Nothing is stored.",
  /** The form's accessible name. */
  formLabel: "Signed call",
  /** The method field. */
  method: "Method",
  /** A wrong method. */
  methodInvalid: "An HTTP method such as POST, up to 20 letters.",
  /** The URL field. */
  url: "URL",
  /** Its hint. */
  urlHint: "The public URL the partner signed.",
  /** A wrong URL. */
  urlInvalid: "An absolute http or https URL.",
  /** The headers field. */
  headers: "Headers",
  /** Its hint. */
  headersHint:
    "One Name: value a line, with Signature-Input and every header it covers.",
  /** A wrong header line. */
  headersInvalid: "Line {line}: Name: value.",
  /** Too many headers. */
  headersTooMany: "At most 100 headers.",
  /** No Signature-Input. */
  headersNoInput: "Add the Signature-Input header.",
  /** The label field. */
  label: "Signature label (optional)",
  /** Its placeholder. */
  labelPlaceholder: "e.g. sig1",
  /** Its hint. */
  labelHint: "Empty: the first signature.",
  /** A wrong label. */
  labelInvalid: "At most 64 characters.",
  /** The submit button. */
  submit: "Build the base",
  /** While building. */
  building: "Building…",
  /** The result card. */
  result: "Signature base",
  /** The covered components. */
  covered: "Covers",
  /** It failed. */
  failedTitle: "The call does not make a signature base",
  /** The result's placeholder before a call. */
  idle: "The base appears here.",
});
