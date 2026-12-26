/**
 * The Partners screens' types, query keys and checks: the client form's
 * draft and its body for `PUT /partners/clients/:id`, the gateway
 * settings' draft, the signature base tool's headers, and each
 * credential's place in time. The checks are the API's own, so the form
 * refuses what the API refuses and accepts what it accepts.
 */
import type { Routes } from "../../api/routes.gen";
import { parseAddressOrRange } from "../../components/addresses";

/** A partner client as the API returns it. */
export type PartnerClientDto =
  Routes["GET /partners/clients/:id"]["responses"][200];

/** The gateway settings as the API returns them. */
export type PartnerSettingsDto =
  Routes["GET /partners/settings"]["responses"][200];

/** `PUT /partners/clients/:id`'s body. */
export type PartnerClientBody = Routes["PUT /partners/clients/:id"]["body"];

/** `PUT /partners/settings`'s body. */
export type PartnerSettingsBody = Routes["PUT /partners/settings"]["body"];

/** The Partners screens' query keys. */
export const partnerKeys = {
  /** Everything of the section. */
  all: ["partners"] as const,
  /** A page of the clients. */
  list: (cursor: string | undefined, limit: number) =>
    ["partners", "list", cursor ?? null, limit] as const,
  /** One client. */
  detail: (id: string) => ["partners", "detail", id] as const,
  /** The sealed secrets that do not open. */
  unreadable: ["partners", "unreadable"] as const,
  /** The gateway settings. */
  settings: ["partners", "settings"] as const,
};

/** An Ed25519 public key as a JWK, the example the key fields show. */
export const JWK_EXAMPLE =
  '{"kty":"OKP","crv":"Ed25519","x":"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"}';

/** A PEM certificate's outline, the example the certificate field shows. */
export const PEM_EXAMPLE =
  "-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIU…\n-----END CERTIFICATE-----";

/** A thumbprint, the example the thumbprint field shows. */
export const THUMBPRINT_EXAMPLE = "2Qx0kq8Hn3nN0u8sZ3mQb5f9bS7w1c6yT4eV0rLpX0k";

/** Addresses, the example the allowlist field shows. */
export const ALLOWLIST_EXAMPLE = "203.0.113.0/24\n2001:db8::/32";

/** Proxies, the example the proxies field shows. */
export const PROXIES_EXAMPLE = "10.0.0.0/8\n2001:db8:1::/48";

/** A public origin, the example its field shows. */
export const ORIGIN_EXAMPLE = "https://api.example.com";

/** A token endpoint, the example its field shows. */
export const TOKEN_ENDPOINT_EXAMPLE = "https://api.example.com/oauth/token";

/** A signed URL, the example the tool's field shows. */
export const URL_EXAMPLE = "https://api.example.com/orders?id=42";

/** A signed call's headers, the example the tool's field shows. */
export const HEADERS_EXAMPLE = [
  'Signature-Input: sig1=("@method" "@path" "content-digest");created=1767225600;keyid="example-1"',
  "Signature: sig1=:aGVsbG8=:",
  "Content-Digest: sha-256=:X48E9qOokqqrvdts8nOJRJN3OWDUoyWxBf7kbu9DBPE=:",
].join("\n");

/** The sign-in methods, in the select's order. */
export const METHODS = [
  "client_secret",
  "private_key_jwt",
  "tls_client_auth",
] as const;

/** A sign-in method. */
export type Method = (typeof METHODS)[number];

/** The request signing algorithms, in the select's order. */
export const ALGS = ["off", "hmac-sha256", "ed25519"] as const;

/** A request signing algorithm. */
export type Alg = (typeof ALGS)[number];

/** The token bindings, in the select's order. */
export const BINDINGS = ["none", "certificate", "dpop"] as const;

/** A token binding. */
export type Binding = (typeof BINDINGS)[number];

/** The message key naming each algorithm (a key holds no `-`). */
export const ALG_KEY = {
  off: "signing_off",
  "hmac-sha256": "signing_hmac",
  ed25519: "signing_ed25519",
} as const satisfies Record<Alg, string>;

/** The overlap choices of a rotation, in days. */
export const OVERLAP_DAYS = [1, 7, 30] as const;

/** The longest PEM the API takes. */
export const MAX_PEM = 16_384;

/** A client id: printable ASCII, no spaces, 1 to 256. */
const CLIENT_ID = /^[\x21-\x7E]{1,256}$/;

/** A key id: letters, digits, `_`, `.` and `-`, 1 to 64. */
const KEY_ID = /^[\w.-]{1,64}$/;

/** A SHA-256 thumbprint: 43 base64url characters. */
const THUMBPRINT = /^[\w-]{43}$/;

/** A component the API takes: a derived component or a lower-case field name. */
const COMPONENT = /^(?:@[a-z-]{1,32}|[\da-z!#$%&'*+.^_`|~-]{1,64})$/;

/** The most components a client may add. */
const MAX_COMPONENTS = 16;

/** The most allowlist entries. */
const MAX_ALLOWLIST = 1_000;

/** The most proxies. */
const MAX_PROXIES = 20;

/** A header name: a token, lower case. */
const HEADER_NAME = /^[\da-z!#$%&'*+.^_`|~-]{1,100}$/;

/** Whether `entry` is an address or a range (`203.0.113.0/24`, `2001:db8::/32`), as the API reads them. */
export function isAddressOrRange(entry: string): boolean {
  return parseAddressOrRange(entry) !== null;
}

/** Whether `entry` is a range of a whole address family, which the API refuses. */
export function isWholeFamily(entry: string): boolean {
  return /^(?:0\.0\.0\.0|::)\/0$/.test(entry);
}

/** A list field's lines, trimmed, blank ones dropped, each with its line number. */
export function linesOf(text: string): { line: number; value: string }[] {
  return text
    .split("\n")
    .map((value, index) => ({ line: index + 1, value: value.trim() }))
    .filter((entry) => entry.value !== "");
}

/** What is wrong with a list of addresses, or `null`. */
export type AddressProblem =
  | { kind: "tooMany" }
  | { kind: "invalid"; line: number }
  | { kind: "whole"; line: number };

/** The first problem of an address list, or `null`. */
export function addressProblem(
  text: string,
  max: number,
  allowWhole: boolean,
): AddressProblem | null {
  const lines = linesOf(text);
  if (lines.length > max) return { kind: "tooMany" };
  for (const { line, value } of lines) {
    if (!allowWhole && isWholeFamily(value)) return { kind: "whole", line };
    if (!isAddressOrRange(value)) return { kind: "invalid", line };
  }
  return null;
}

/** An Ed25519 public key as the API takes it. */
export interface Jwk {
  /** Always `"OKP"`. */
  readonly kty: "OKP";
  /** Always `"Ed25519"`. */
  readonly crv: "Ed25519";
  /** The public key, base64url, 43 characters. */
  readonly x: string;
}

/** `text` read as an Ed25519 public JWK: the key, or why it is not one. */
export function parseJwk(text: string): Jwk | "invalid" | "private" {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return "invalid";
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "invalid";
  }
  const record = value as Record<string, unknown>;
  if ("d" in record) return "private";
  if (
    record.kty !== "OKP" ||
    record.crv !== "Ed25519" ||
    typeof record.x !== "string" ||
    !/^[\w-]{43}$/.test(record.x)
  ) {
    return "invalid";
  }
  return { kty: "OKP", crv: "Ed25519", x: record.x };
}

/** A public key PEM, as the API reads one: one `PUBLIC KEY` block. */
const PUBLIC_KEY_PEM =
  /^-----BEGIN PUBLIC KEY-----\s[\s\S]+\s-----END PUBLIC KEY-----$/;

/** A PEM certificate (a chain is read by its first). */
const CERTIFICATE_PEM =
  /^-----BEGIN CERTIFICATE-----\s[\s\S]+\s-----END CERTIFICATE-----$/;

/** Any private key's PEM armour: PKCS #8, encrypted, or a legacy `RSA`/`EC` one. */
const PRIVATE_KEY_PEM = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;

/** Why a pasted key or certificate cannot be registered. */
export type PemProblem = "required" | "tooLong" | "invalid" | "private";

/**
 * Why `text`, pasted into the key dialog (`kind: "key"`: an Ed25519 public
 * key as a JWK or a public key PEM) or the certificate dialog, cannot be
 * sent; `undefined` when it can. A private key, as a JWK with `d` or a
 * private key PEM, is `"private"`, so it never leaves the page.
 */
export function pemProblem(
  kind: "key" | "certificate",
  text: string,
): PemProblem | undefined {
  const pasted = text.trim();
  if (pasted === "") return "required";
  if (pasted.length > MAX_PEM) return "tooLong";
  if (PRIVATE_KEY_PEM.test(pasted)) return "private";
  if (kind === "certificate") {
    return CERTIFICATE_PEM.test(pasted) ? undefined : "invalid";
  }
  if (pasted.startsWith("{")) {
    const jwk = parseJwk(pasted);
    return typeof jwk === "object" ? undefined : jwk;
  }
  return PUBLIC_KEY_PEM.test(pasted) ? undefined : "invalid";
}

/** The client form's fields, as typed. */
export interface ClientDraft {
  /** The client id (fixed once made). */
  readonly id: string;
  /** The partner's name. */
  readonly partner: string;
  /** Whether its calls are accepted. */
  readonly active: boolean;
  /** How it signs in; `""` until chosen. */
  readonly method: Method | "";
  /** A new assertion key, as JWK text (private_key_jwt with none kept). */
  readonly assertionJwk: string;
  /** A new thumbprint (tls_client_auth with none kept). */
  readonly thumbprint: string;
  /** How it signs its calls. */
  readonly alg: Alg;
  /** A new signing key, as JWK text (ed25519 with none kept). */
  readonly signingJwk: string;
  /** The signature's tag. */
  readonly tag: string;
  /** The extra components, comma-separated. */
  readonly components: string;
  /** Its token binding. */
  readonly binding: Binding;
  /** Its allowlist, one entry a line. */
  readonly allowlist: string;
  /** Why, for the audit log. */
  readonly reason: string;
}

/** A field of {@link ClientDraft}. */
export type ClientField = keyof ClientDraft;

/** The form of a new client. */
export const EMPTY_CLIENT: ClientDraft = Object.freeze({
  id: "",
  partner: "",
  active: true,
  method: "",
  assertionJwk: "",
  thumbprint: "",
  alg: "off",
  signingJwk: "",
  tag: "",
  components: "",
  binding: "none",
  allowlist: "",
  reason: "",
});

/** The form over a stored client. */
export function draftOf(client: PartnerClientDto): ClientDraft {
  const signing = client.requestSigning;
  return {
    id: client.id,
    partner: client.partner ?? "",
    active: client.active,
    method: client.clientAuth.method,
    assertionJwk: "",
    thumbprint: "",
    alg: signing.alg,
    signingJwk: "",
    tag: signing.alg === "off" ? "" : (signing.tag ?? ""),
    components:
      signing.alg === "off" ? "" : (signing.components ?? []).join(", "),
    binding: client.tokenBinding.mode,
    allowlist: client.ipAllowlist.join("\n"),
    reason: "",
  };
}

/** The components field's names. */
export function componentsOf(text: string): string[] {
  return text
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
}

/** Whether the stored client already holds credentials of `method`, which a save keeps. */
export function keepsSignIn(
  before: PartnerClientDto | undefined,
  method: Method | "",
): boolean {
  return before !== undefined && before.clientAuth.method === method;
}

/** Whether the stored client already holds signing credentials of `alg`, which a save keeps. */
export function keepsSigning(
  before: PartnerClientDto | undefined,
  alg: Alg,
): boolean {
  return before !== undefined && before.requestSigning.alg === alg;
}

/** Why a field is refused: a message key of the form's catalogue, with its argument. */
export type ClientProblem =
  | { key: "idInvalid" }
  | { key: "partnerTooLong" }
  | { key: "methodRequired" }
  | { key: "jwkInvalid" }
  | { key: "jwkPrivate" }
  | { key: "thumbprintInvalid" }
  | { key: "tagInvalid" }
  | { key: "componentsInvalid" }
  | { key: "bindingNeedsCertificate" }
  | { key: "allowlistTooMany" }
  | { key: "allowlistInvalid"; line: number }
  | { key: "allowlistWhole"; line: number }
  | { key: "reasonRequired" };

/** A JWK field's problem, or `undefined`. */
function jwkProblem(text: string): ClientProblem | undefined {
  const parsed = parseJwk(text.trim());
  if (parsed === "invalid") return { key: "jwkInvalid" };
  if (parsed === "private") return { key: "jwkPrivate" };
  return undefined;
}

/** Every refused field of `draft`, against the stored client when editing. */
export function checkClient(
  draft: ClientDraft,
  before: PartnerClientDto | undefined,
): Partial<Record<ClientField, ClientProblem>> {
  const problems: Partial<Record<ClientField, ClientProblem>> = {};
  if (!CLIENT_ID.test(draft.id)) problems.id = { key: "idInvalid" };
  if (draft.partner.trim().length > 256) {
    problems.partner = { key: "partnerTooLong" };
  }
  if (draft.method === "") {
    problems.method = { key: "methodRequired" };
  } else if (!keepsSignIn(before, draft.method)) {
    if (draft.method === "private_key_jwt") {
      const problem = jwkProblem(draft.assertionJwk);
      if (problem !== undefined) problems.assertionJwk = problem;
    } else if (
      draft.method === "tls_client_auth" &&
      !THUMBPRINT.test(draft.thumbprint.trim())
    ) {
      problems.thumbprint = { key: "thumbprintInvalid" };
    }
  }
  if (draft.alg === "ed25519" && !keepsSigning(before, "ed25519")) {
    const problem = jwkProblem(draft.signingJwk);
    if (problem !== undefined) problems.signingJwk = problem;
  }
  if (draft.alg !== "off") {
    if (draft.tag.trim().length > 64) problems.tag = { key: "tagInvalid" };
    const names = componentsOf(draft.components);
    if (
      names.length > MAX_COMPONENTS ||
      names.some(
        (name) => !COMPONENT.test(name) || name === "@signature-params",
      )
    ) {
      problems.components = { key: "componentsInvalid" };
    }
  }
  if (
    draft.binding === "certificate" &&
    draft.method !== "" &&
    draft.method !== "tls_client_auth"
  ) {
    problems.binding = { key: "bindingNeedsCertificate" };
  }
  const address = addressProblem(draft.allowlist, MAX_ALLOWLIST, false);
  if (address !== null) {
    problems.allowlist =
      address.kind === "tooMany"
        ? { key: "allowlistTooMany" }
        : address.kind === "whole"
          ? { key: "allowlistWhole", line: address.line }
          : { key: "allowlistInvalid", line: address.line };
  }
  const reason = draft.reason.trim();
  if (reason === "" || reason.length > 500) {
    problems.reason = { key: "reasonRequired" };
  }
  return problems;
}

/** A credential's dates, as the API takes them back. */
function dates(entry: {
  readonly notBefore?: number;
  readonly notAfter?: number;
}): { notBefore?: number; notAfter?: number } {
  return {
    ...(entry.notBefore === undefined ? {} : { notBefore: entry.notBefore }),
    ...(entry.notAfter === undefined ? {} : { notAfter: entry.notAfter }),
  };
}

/** `PUT /partners/clients/:id`'s body for a checked `draft`. */
export function bodyOf(
  draft: ClientDraft,
  before: PartnerClientDto | undefined,
): PartnerClientBody {
  const method = draft.method as Method;
  const auth = before?.clientAuth;
  let clientAuth: PartnerClientBody["client"]["clientAuth"];
  if (method === "client_secret") {
    clientAuth = { method };
  } else if (method === "private_key_jwt") {
    clientAuth = {
      method,
      keys:
        auth?.method === "private_key_jwt"
          ? auth.keys.map((key) => ({
              keyId: key.keyId,
              jwk: key.jwk,
              ...dates(key),
            }))
          : [{ jwk: parseJwk(draft.assertionJwk.trim()) as Jwk }],
    };
  } else {
    clientAuth = {
      method,
      thumbprints:
        auth?.method === "tls_client_auth"
          ? auth.thumbprints.map((entry) => ({
              keyId: entry.keyId,
              thumbprint: entry.thumbprint,
              ...dates(entry),
            }))
          : [{ thumbprint: draft.thumbprint.trim() }],
    };
  }
  const tag = draft.tag.trim();
  const components = componentsOf(draft.components);
  const extras = {
    ...(tag === "" ? {} : { tag }),
    ...(components.length === 0 ? {} : { components }),
  };
  const signing = before?.requestSigning;
  let requestSigning: PartnerClientBody["client"]["requestSigning"];
  if (draft.alg === "off") {
    requestSigning = { alg: "off" };
  } else if (draft.alg === "hmac-sha256") {
    requestSigning = { alg: "hmac-sha256", ...extras };
  } else {
    requestSigning = {
      alg: "ed25519",
      keys:
        signing?.alg === "ed25519"
          ? signing.keys.map((key) => ({
              keyId: key.keyId,
              jwk: key.jwk,
              ...dates(key),
            }))
          : [{ jwk: parseJwk(draft.signingJwk.trim()) as Jwk }],
      ...extras,
    };
  }
  const partner = draft.partner.trim();
  const sameBinding = before?.tokenBinding.mode === draft.binding;
  return {
    client: {
      ...(partner === "" ? {} : { partner }),
      active: draft.active,
      clientAuth,
      requestSigning,
      tokenBinding: {
        mode: draft.binding,
        ...(sameBinding && before.tokenBinding.since !== undefined
          ? { since: before.tokenBinding.since }
          : {}),
      },
      ipAllowlist: linesOf(draft.allowlist).map((entry) => entry.value),
    },
    revision: before?.revision ?? null,
    reason: draft.reason.trim(),
  };
}

/** One credential of a client, whichever kind. */
export interface CredentialView {
  /** Its key id. */
  readonly keyId: string;
  /** When it starts; `undefined` from its registration. */
  readonly notBefore?: number;
  /** When it ends; `undefined` for no end. */
  readonly notAfter?: number;
  /** When it was first stored; `undefined` for one stored before the API recorded it. */
  readonly registeredAt?: number;
  /** When it was last used. */
  readonly lastUsedAt?: number;
  /** A sealed secret that does not open. */
  readonly unreadable: boolean;
}

/** The credentials a client signs in with. */
export function signInCredentials(
  client: PartnerClientDto,
): readonly CredentialView[] {
  const auth = client.clientAuth;
  const list =
    auth.method === "client_secret"
      ? auth.secrets
      : auth.method === "private_key_jwt"
        ? auth.keys
        : auth.thumbprints;
  return list.map(viewOf);
}

/** The credentials a client signs its calls with (none when it does not sign). */
export function signingCredentials(
  client: PartnerClientDto,
): readonly CredentialView[] {
  const signing = client.requestSigning;
  if (signing.alg === "off") return [];
  return (signing.alg === "hmac-sha256" ? signing.secrets : signing.keys).map(
    viewOf,
  );
}

/** A credential of the API's as a {@link CredentialView}. */
function viewOf(entry: {
  readonly keyId: string;
  readonly notBefore?: number;
  readonly notAfter?: number;
  readonly registeredAt?: number;
  readonly lastUsedAt?: number;
  readonly unreadable?: boolean;
}): CredentialView {
  return {
    keyId: entry.keyId,
    ...dates(entry),
    ...(entry.registeredAt === undefined
      ? {}
      : { registeredAt: entry.registeredAt }),
    ...(entry.lastUsedAt === undefined ? {} : { lastUsedAt: entry.lastUsedAt }),
    unreadable: entry.unreadable === true,
  };
}

/** Where a credential stands at `now`. */
export type CredentialState = "live" | "upcoming" | "ended" | "unreadable";

/** Where `credential` stands at `now`. */
export function stateOf(
  credential: CredentialView,
  now: number,
): CredentialState {
  if (credential.unreadable) return "unreadable";
  if (credential.notBefore !== undefined && credential.notBefore > now) {
    return "upcoming";
  }
  if (credential.notAfter !== undefined && credential.notAfter <= now) {
    return "ended";
  }
  return "live";
}

/** The latest use of any of a client's credentials. */
export function lastUsedOf(client: PartnerClientDto): number | undefined {
  let latest: number | undefined;
  for (const credential of [
    ...signInCredentials(client),
    ...signingCredentials(client),
  ]) {
    if (
      credential.lastUsedAt !== undefined &&
      (latest === undefined || credential.lastUsedAt > latest)
    ) {
      latest = credential.lastUsedAt;
    }
  }
  return latest;
}

/** A bar of the timeline: where a credential starts and ends, as shares of the window (0 to 1). */
export interface TimelineBar {
  /** Its key id. */
  readonly keyId: string;
  /**
   * Where it starts: its `notBefore`, else when it was registered
   * (`registeredAt`, cut to the window's start), else the window's start.
   */
  readonly from: number;
  /**
   * Where it is known to be live from: `from` for a credential with a
   * `notBefore` or a `registeredAt`; for one with neither (stored before the
   * API recorded registrations), its last use or today, whichever is
   * earlier, cut to the window and to its end. Before it, the bar is drawn
   * faint.
   */
  readonly knownFrom: number;
  /** Where it ends. */
  readonly to: number;
  /** Whether it runs past the window's end (no end, or a later one). */
  readonly open: boolean;
  /** Whether its start is unknown (neither `notBefore` nor `registeredAt`). */
  readonly openStart: boolean;
  /** Where it stands now. */
  readonly state: CredentialState;
}

/** A credential timeline: its window, today in it, and a bar per credential. */
export interface Timeline {
  /** The window's first moment (ms since the epoch). */
  readonly start: number;
  /** The window's last moment (ms since the epoch). */
  readonly end: number;
  /** Where today stands, from 0 to 1. */
  readonly now: number;
  /** Each credential's bar, in the order given. */
  readonly bars: readonly TimelineBar[];
}

/** The timeline of `credentials` around `now`: a window from 30 days before to 30 days after, widened to every bound, and each credential's bar in it. */
export function timelineOf(
  credentials: readonly CredentialView[],
  now: number,
): Timeline {
  const day = 86_400_000;
  let start = now - 30 * day;
  let end = now + 30 * day;
  for (const credential of credentials) {
    if (credential.notBefore !== undefined) {
      start = Math.min(start, credential.notBefore);
      end = Math.max(end, credential.notBefore + day);
    }
    if (credential.notAfter !== undefined) {
      end = Math.max(end, credential.notAfter + day);
    }
  }
  const span = end - start;
  const at = (time: number) => (time - start) / span;
  return {
    start,
    end,
    now: at(now),
    bars: credentials.map((credential) => {
      const to =
        credential.notAfter === undefined ? 1 : at(credential.notAfter);
      const begins = credential.notBefore ?? credential.registeredAt;
      if (begins !== undefined) {
        // A notBefore widens the window; a registration is cut to it.
        const from =
          credential.notBefore === undefined
            ? Math.min(to, Math.max(0, at(begins)))
            : at(begins);
        return {
          keyId: credential.keyId,
          from,
          knownFrom: from,
          to,
          open: credential.notAfter === undefined,
          openStart: false,
          state: stateOf(credential, now),
        };
      }
      const seen = Math.min(now, credential.lastUsedAt ?? now);
      return {
        keyId: credential.keyId,
        from: 0,
        knownFrom: Math.min(to, Math.max(0, at(seen))),
        to,
        open: credential.notAfter === undefined,
        openStart: true,
        state: stateOf(credential, now),
      };
    }),
  };
}

/** The certificate source presets the gateway reads. */
export const CERTIFICATE_PRESETS = [
  "rfc9440",
  "envoy",
  "aws-alb",
  "gcp",
  "nginx",
  "cloudflare",
  "traefik",
] as const;

/** Each preset as people know it. */
export const PRESET_LABELS: Record<
  (typeof CERTIFICATE_PRESETS)[number],
  string
> = {
  rfc9440: "Client-Cert (RFC 9440)",
  envoy: "Envoy (x-forwarded-client-cert)",
  "aws-alb": "AWS ALB (x-amzn-mtls-clientcert)",
  gcp: "Google Cloud load balancer",
  nginx: "NGINX (ssl-client-cert)",
  cloudflare: "Cloudflare (cf-client-cert-der-base64)",
  traefik: "Traefik (x-forwarded-tls-client-cert)",
};

/** The settings form's certificate source choice. */
export type SourceChoice =
  "" | "none" | "header" | (typeof CERTIFICATE_PRESETS)[number];

/** The settings form's fields. */
export interface SettingsDraft {
  /** The public origin. */
  readonly publicOrigin: string;
  /** The token endpoint, or empty. */
  readonly tokenEndpoint: string;
  /** The proxies, one a line. */
  readonly proxies: string;
  /** The floor. */
  readonly floor: "production" | "always" | "off";
  /** Where the certificate is read. */
  readonly source: SourceChoice;
  /** The custom header. */
  readonly header: string;
  /** Whether the custom header holds a thumbprint. */
  readonly headerThumbprint: boolean;
  /** Why, for the audit log. */
  readonly reason: string;
}

/** A field of {@link SettingsDraft}. */
export type SettingsField = keyof SettingsDraft;

/** The form over the stored settings. */
export function settingsDraftOf(view: PartnerSettingsDto): SettingsDraft {
  const from = view.certificate?.from;
  return {
    publicOrigin: view.publicOrigin,
    tokenEndpoint: view.tokenEndpoint ?? "",
    proxies: (view.proxies ?? []).join("\n"),
    floor: view.floor ?? "production",
    source:
      from === undefined ? "none" : typeof from === "string" ? from : "header",
    header: typeof from === "object" ? from.header : "",
    headerThumbprint: typeof from === "object" && from.thumbprint === true,
    reason: "",
  };
}

/** Why a settings field is refused: a message key of the settings catalogue, with its argument. */
export type SettingsProblem =
  | { key: "publicOriginInvalid" }
  | { key: "tokenEndpointInvalid" }
  | { key: "proxiesTooMany" }
  | { key: "proxiesInvalid"; line: number }
  | { key: "headerInvalid" }
  | { key: "reasonRequired" };

/** `text` as a URL, or `undefined`. */
function urlOf(text: string): URL | undefined {
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
}

/** Whether `text` is an http or https origin, with no path, query or fragment. */
export function isOrigin(text: string): boolean {
  const url = urlOf(text);
  return (
    url !== undefined &&
    (url.protocol === "https:" || url.protocol === "http:") &&
    url.origin === text.replace(/\/$/, "")
  );
}

/** Every refused field of `draft`. */
export function checkSettings(
  draft: SettingsDraft,
): Partial<Record<SettingsField, SettingsProblem>> {
  const problems: Partial<Record<SettingsField, SettingsProblem>> = {};
  if (!isOrigin(draft.publicOrigin.trim())) {
    problems.publicOrigin = { key: "publicOriginInvalid" };
  }
  const endpoint = draft.tokenEndpoint.trim();
  if (endpoint !== "") {
    const url = urlOf(endpoint);
    if (
      url === undefined ||
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.search !== "" ||
      url.hash !== "" ||
      endpoint.includes("?") ||
      endpoint.includes("#")
    ) {
      problems.tokenEndpoint = { key: "tokenEndpointInvalid" };
    }
  }
  const proxies = addressProblem(draft.proxies, MAX_PROXIES, true);
  if (proxies !== null) {
    problems.proxies =
      proxies.kind === "tooMany"
        ? { key: "proxiesTooMany" }
        : { key: "proxiesInvalid", line: proxies.line };
  }
  if (draft.source === "header" && !HEADER_NAME.test(draft.header.trim())) {
    problems.header = { key: "headerInvalid" };
  }
  const reason = draft.reason.trim();
  if (reason === "" || reason.length > 500) {
    problems.reason = { key: "reasonRequired" };
  }
  return problems;
}

/** `PUT /partners/settings`'s body for a checked `draft`. */
export function settingsBodyOf(
  draft: SettingsDraft,
  revision: number | null,
): PartnerSettingsBody {
  const endpoint = draft.tokenEndpoint.trim();
  const proxies = linesOf(draft.proxies).map((entry) => entry.value);
  const source = draft.source;
  return {
    settings: {
      publicOrigin: draft.publicOrigin.trim().replace(/\/$/, ""),
      ...(endpoint === "" ? {} : { tokenEndpoint: endpoint }),
      ...(proxies.length === 0 ? {} : { proxies }),
      floor: draft.floor,
      ...(source === "" || source === "none"
        ? {}
        : source === "header"
          ? {
              certificate: {
                from: {
                  header: draft.header.trim(),
                  ...(draft.headerThumbprint ? { thumbprint: true } : {}),
                },
              },
            }
          : { certificate: { from: source } }),
    },
    revision,
    reason: draft.reason.trim(),
  };
}

/** Why the tool's headers are refused, or `null`. */
export type HeadersProblem =
  | { key: "headersInvalid"; line: number }
  | { key: "headersTooMany" }
  | { key: "headersNoInput" };

/** The tool's headers field read: the headers by lower-case name, or its first problem. */
export type HeadersRead =
  | { readonly ok: true; readonly headers: Record<string, string> }
  | { readonly ok: false; readonly problem: HeadersProblem };

/** The tool's headers field as headers by lower-case name (repeats joined with `, `), or its first problem. */
export function headersOf(text: string): HeadersRead {
  const lines = linesOf(text);
  if (lines.length > 100) {
    return { ok: false, problem: { key: "headersTooMany" } };
  }
  const headers: Record<string, string> = {};
  for (const { line, value } of lines) {
    const colon = value.indexOf(":");
    const name = colon <= 0 ? "" : value.slice(0, colon).trim().toLowerCase();
    if (!HEADER_NAME.test(name) || value.length - colon - 1 > 8_192) {
      return { ok: false, problem: { key: "headersInvalid", line } };
    }
    const content = value.slice(colon + 1).trim();
    headers[name] =
      headers[name] === undefined ? content : `${headers[name]}, ${content}`;
  }
  if (headers["signature-input"] === undefined) {
    return { ok: false, problem: { key: "headersNoInput" } };
  }
  return { ok: true, headers };
}

/** An HTTP method, the example the tool's field shows. */
export const METHOD_EXAMPLE = "POST";

/** Whether `text` is an absolute http or https URL. */
export function isHttpUrl(text: string): boolean {
  const url = urlOf(text);
  return (
    url !== undefined && (url.protocol === "https:" || url.protocol === "http:")
  );
}

/** Whether `text` is a key id. */
export function isKeyId(text: string): boolean {
  return KEY_ID.test(text);
}

/** Whether `text` is an HTTP method token of at most 20 characters. */
export function isMethod(text: string): boolean {
  return /^[a-z]{1,20}$/i.test(text);
}
