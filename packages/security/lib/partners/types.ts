/** `./partners`' public types, in one module. */
import type {
  BunRequest,
  BunResponse,
  LoggerLike,
  NextFunction,
} from "@bunnery/common";
import type { ForwardedCertificatePreset } from "@bunnery/common/mtls";
import type { ReplayStore } from "@bunnery/signatures";
import type { JsonValue } from "@bunnery/contract";
import type { Security } from "../engine/security";
import type { SecurityStoreDriver } from "../store/types";

/** An Ed25519 public key as a JWK (RFC 8037): no private member. */
export interface Ed25519PublicJwk {
  /** The key type: `"OKP"`. */
  readonly kty: "OKP";
  /** The curve: `"Ed25519"`. */
  readonly crv: "Ed25519";
  /** The public key, 32 bytes as base64url (43 characters). */
  readonly x: string;
}

/**
 * A credential that can overlap with its successor: during a rotation the
 * old and the new one are both live, each under its own key id.
 */
interface Live {
  /**
   * Public: shown in logs and named by the partner (a signature's `keyid`,
   * an assertion's `kid`). Unique within the client; letters, digits, `_`,
   * `.` and `-`, 1 to 64 of them.
   */
  readonly keyId: string;
  /** Milliseconds since the epoch before which it is not accepted. Default: accepted from the start. */
  readonly notBefore?: number;
  /** Milliseconds since the epoch from which it is no longer accepted: the end of an overlap. Default: until it is removed. */
  readonly notAfter?: number;
  /**
   * Milliseconds since the epoch when it was first stored. `partnerRegistry`
   * sets it on a credential's first save and keeps it on every later one;
   * a credential stored before it was recorded has none. It is a record,
   * not a check: `notBefore` is what limits when it is accepted.
   */
  readonly registeredAt?: number;
}

/**
 * One OAuth client of a partner, and how each of its calls is checked: its
 * four settings. The `clients` callback answers one on every call, so a
 * change applies on the next call.
 */
export interface PartnerClient {
  /** The OAuth `client_id`. */
  readonly id: string;
  /** The partner it belongs to; several clients may share one. Default: none. */
  readonly partner?: string;
  /** Whether it may call. A client (or its partner) switched off is refused at once, even with a live token. */
  readonly active: boolean;
  /**
   * Changes on every write. The compiled policy is kept by id and revision,
   * so a client answered again with the same revision is not compiled again:
   * change it whenever anything else changes.
   */
  readonly revision: number | string;

  /** 1. How the client authenticates at the token endpoint: exactly one method. */
  readonly clientAuth:
    | {
        /** A secret the server made, sent with HTTP Basic or in the form. */
        readonly method: "client_secret";
        /** The live secrets, each as the hex SHA-256 of its bytes (`sha256:<hex>` or the 64 hex digits alone). At most 3. */
        readonly secrets: readonly (Live & {
          /** The SHA-256 of the secret, hex, optionally prefixed `sha256:`. */
          readonly sha256: string;
        })[];
      }
    | {
        /** A JWT signed with the client's key (RFC 7523). */
        readonly method: "private_key_jwt";
        /** The client's live public keys. At most 3. */
        readonly keys: readonly (Live & {
          /** The public key. */
          readonly jwk: Ed25519PublicJwk;
        })[];
      }
    | {
        /** A client certificate whose thumbprint is registered (RFC 8705). */
        readonly method: "tls_client_auth";
        /** The live certificates' thumbprints. At most 3. */
        readonly thumbprints: readonly (Live & {
          /** The SHA-256 of the certificate's DER, base64url, unpadded: 43 characters. */
          readonly thumbprint: string;
        })[];
      };

  /** 2. Whether, and how, each API call is signed (RFC 9421). */
  readonly requestSigning:
    | {
        /** Calls are not signed. */
        readonly alg: "off";
      }
    | {
        /** Signed with a secret the server made. */
        readonly alg: "hmac-sha256";
        /** The live secrets, each at least 32 bytes. At most 3. Never logged nor answered. */
        readonly secrets: readonly (Live & {
          /** The secret's bytes. */
          readonly secret: Uint8Array;
        })[];
        /** The `tag` parameter that picks the signature to check. Default: none, and a call must carry exactly one signature. */
        readonly tag?: string;
        /** Components a signature must cover besides `@method`, `@target-uri` and, with a body, `content-digest` and `content-type`. Default: none. */
        readonly components?: readonly string[];
      }
    | {
        /** Signed with the client's Ed25519 key. */
        readonly alg: "ed25519";
        /** The client's live public keys. At most 3. */
        readonly keys: readonly (Live & {
          /** The public key. */
          readonly jwk: Ed25519PublicJwk;
        })[];
        /** The `tag` parameter that picks the signature to check. Default: none, and a call must carry exactly one signature. */
        readonly tag?: string;
        /** Components a signature must cover besides `@method`, `@target-uri` and, with a body, `content-digest` and `content-type`. Default: none. */
        readonly components?: readonly string[];
      };

  /** 3. What the client's tokens are bound to. */
  readonly tokenBinding: {
    /** `"none"`, the client certificate (RFC 8705), or a DPoP key (RFC 9449). */
    readonly mode: "none" | "certificate" | "dpop";
    /** Milliseconds since the epoch: a token issued before it is refused once binding is required. Default: none. */
    readonly since?: number;
  };

  /** 4. The addresses and ranges the client may call from; empty means any. Never the only proof. */
  readonly ipAllowlist: readonly string[];
}

/** What the app's `token` callback says about a call's access token. */
export interface PartnerToken {
  /** The client the token was issued to. */
  readonly clientId: string;
  /** Its confirmation claim (`cnf`): what it is bound to. Default: nothing. */
  readonly confirmation?: {
    /** The thumbprint of the client certificate it is bound to (RFC 8705). */
    readonly "x5t#S256"?: string;
    /** The thumbprint of the DPoP key it is bound to (RFC 9449). */
    readonly jkt?: string;
  };
  /** When it was issued, in milliseconds since the epoch. Default: unknown, and a binding's `since` refuses it. */
  readonly issuedAt?: number;
}

/** A partner call that passed every check, as {@link partnerOf} reads it. */
export interface VerifiedPartner {
  /** The client, as the `clients` callback answered it. */
  readonly client: PartnerClient;
  /** The key id that signed the call; `undefined` when the client does not sign. */
  readonly keyId: string | undefined;
  /** The client's address, as the allowlist checked it. */
  readonly address: string;
  /** What its token was bound to. */
  readonly binding: "none" | "certificate" | "dpop";
}

/** Why a partner call was refused: the `code` of the answer. */
export type PartnerProblem =
  | "token-missing"
  | "token-invalid"
  | "client-unknown"
  | "client-inactive"
  | "client-below-floor"
  | "address-not-allowed"
  | "certificate-missing"
  | "certificate-binding-mismatch"
  | "dpop-required"
  | "dpop-proof-invalid"
  | "dpop-key-mismatch"
  | "dpop-token-predates-requirement"
  | "dpop-replay"
  | "signature-missing"
  | "signature-malformed"
  | "signature-components"
  | "signature-algorithm"
  | "signature-window"
  | "signature-unknown-key"
  | "signature-invalid"
  | "signature-digest"
  | "signature-replay"
  | "replay-store-unavailable";

/** How `partnerVerification()` checks partners' calls. */
export interface PartnerVerificationOptions {
  /**
   * The client with this id, or `undefined` when there is none. Called on
   * every call, so a revoked client or a new key applies on the next one;
   * each answer is checked and compiled once per id and `revision`.
   */
  readonly clients: (
    clientId: string,
  ) => PartnerClient | undefined | Promise<PartnerClient | undefined>;
  /**
   * The app's own access-token check: what the call's token says, or
   * `undefined` when it has none or it is not valid. The token is the
   * app's (its JWTs, its opaque tokens); this checks what the client's
   * policy and the token's binding require of the call.
   */
  readonly token: (
    req: BunRequest,
  ) => PartnerToken | undefined | Promise<PartnerToken | undefined>;
  /**
   * The origin partners address and sign, `https://api.example.com`: what
   * `@target-uri` and `@authority` are built from, and what a DPoP proof's
   * `htu` must name. Behind a proxy the request's own URL is the internal
   * one, so it is never taken from `Host` or `X-Forwarded-*`. A function of
   * the request for an API served under several host names; it must answer
   * an origin the app chose, never one read from the request's headers.
   */
  readonly publicOrigin: string | ((req: BunRequest) => string);
  /**
   * Where nonces and DPoP `jti`s are claimed, so each is accepted once:
   * `memoryReplayStore()` for one process, or `replayStore(cache)` from
   * `@bunnery/signatures/server` shared across instances. A store that
   * throws refuses the call with a `503`, never lets it through.
   */
  readonly replay: ReplayStore;
  /**
   * The proxies whose `X-Forwarded-For` counts, as addresses and ranges
   * (`10.0.0.0/8`), at most 20. Default: none, and a client's address is
   * the socket peer whatever the app's own `trustProxy` trusts.
   */
  readonly proxies?: readonly string[];
  /**
   * When a client must use a client certificate, request signing or DPoP,
   * so that a copied bearer token is never enough: `"production"` when
   * `NODE_ENV` is `production` (read once, here), `"always"`, or `"off"`.
   * A client below it is refused with `client-below-floor`. Default:
   * `"production"`.
   */
  readonly floor?: "production" | "always" | "off";
  /**
   * Answer every refusal of one status with the same `detail`, so the text
   * tells a caller nothing about which check failed. The `code` stays.
   * Default: `false`, a specific `detail` per refusal.
   */
  readonly uniformErrors?: boolean;
  /**
   * Add the server's signature base to a `signature-invalid` refusal, as
   * `base`, for a partner to compare with its own. It shows which URL and
   * fields the server saw: refused when `NODE_ENV` is `production`.
   * Default: `false`.
   */
  readonly debugSignatureBase?: boolean;
  /**
   * The token endpoint's URL, as partners call it: the audience a client
   * assertion must name and the URL a DPoP proof at the token endpoint
   * signs. Needed by `authenticateClient()` and `tokenEndpoint()` alone.
   */
  readonly tokenEndpoint?: string;
  /**
   * Called with each call's outcome: every refusal (`partner.refused`, from
   * `requests()` and from the token endpoint), every verified call
   * (`partner.request`), and the first call of a client from an address it
   * has not called from before (`partner.newAddress`, never for the first
   * address a client calls from). Synchronous and never awaited; an error
   * it throws is logged and ignored. `analyticsPartnerHook()` from
   * `./analytics` counts the events and keeps the refusals as security
   * events. Default: nothing is recorded, and no address is remembered.
   */
  readonly record?: (event: PartnerEvent) => void;
  /**
   * The engine (`createSecurity()`): with `record`, the addresses each
   * client called from are remembered in its shared store, so a fleet
   * learns each address once, and keyed as its policy keys addresses (an
   * IPv6 address by its `keys.ipv6Prefix` network). Without it, each
   * process remembers its own, at most 10,000 clients and addresses.
   */
  readonly security?: Pick<Security, "policy">;
}

/** What `partnerVerification({ record })` is called with. */
export interface PartnerEvent {
  /**
   * `partner.refused`: a call or a token request was refused;
   * `partner.request`: a call was verified, or the token endpoint
   * authenticated a client (`endpoint: "token"`); `partner.newAddress`: a
   * verified call or token request came from an address its client had not
   * called from in 90 days, and it was not the client's first.
   */
  readonly type: "partner.refused" | "partner.request" | "partner.newAddress";
  /** When, in milliseconds since the epoch. */
  readonly at: number;
  /** Where: an API call (`requests()`) or the token endpoint. */
  readonly endpoint: "requests" | "token";
  /**
   * The client's id, once the client is known: absent for a refusal that
   * came before it was found (no token, an unknown client), so an id a
   * caller made up is never recorded.
   */
  readonly client?: string;
  /** The client's partner, when its policy names one. */
  readonly partner?: string;
  /** A refusal's code: a call's `code`, or the token endpoint's recorded reason. */
  readonly code?: PartnerProblem | TokenRefusal;
  /** What a refusal's check found, when it says more than its code. Never a secret or a signature. */
  readonly reason?: string;
  /** A refusal's status. */
  readonly status?: number;
  /** The client's address, as the allowlist checks it. */
  readonly address: string;
  /** The address's key: an IPv4 address itself, an IPv6 one its network (`2001:db8:1:2::/64`). */
  readonly addressKey: string;
  /** The request's method. */
  readonly method: string;
  /** The request's path as received, without its query. */
  readonly path: string;
  /** The key id that signed a verified call, or authenticated a token request. */
  readonly keyId?: string;
}

/** Why the token endpoint refused a client. Recorded, never sent. */
export type TokenRefusal =
  | "client-auth-ambiguous"
  | "client-unknown"
  | "client-inactive"
  | "client-below-floor"
  | "address-not-allowed"
  | "client-method-not-allowed"
  | "client-secret-invalid"
  | "assertion-invalid"
  | "assertion-replay"
  | "certificate-missing"
  | "certificate-unknown"
  | "dpop-invalid"
  | "dpop-replay"
  | "replay-store-unavailable";

/** A client the token endpoint authenticated: what the token it mints needs. */
export interface AuthenticatedClient {
  /** The client, as the callback answered it. */
  readonly client: PartnerClient;
  /** The key id of the credential that matched: the secret, the assertion key or the certificate. */
  readonly keyId: string;
  /** The method it authenticated with: always the one its policy names. */
  readonly method: PartnerClient["clientAuth"]["method"];
  /** The address it called from. */
  readonly address: string;
  /**
   * What to put in the token's `cnf` claim: `{ "x5t#S256" }` for certificate
   * binding, `{ jkt }` for DPoP, `undefined` for none.
   */
  readonly confirmation:
    { readonly "x5t#S256": string } | { readonly jkt: string } | undefined;
  /** The `token_type` to answer: `"DPoP"` for a DPoP-bound token, otherwise `"Bearer"`. */
  readonly tokenType: "DPoP" | "Bearer";
}

/** What `authenticateClient()` answers: the client, or the refusal to send. */
export type ClientAuthentication =
  | ({
      /** The client is authenticated. */
      readonly ok: true;
    } & AuthenticatedClient)
  | {
      /** The client is refused. */
      readonly ok: false;
      /** The status to answer: 401, 400 for a DPoP proof, 503 when the replay store failed. */
      readonly status: 400 | 401 | 503;
      /** The OAuth `error` (RFC 6749 §5.2, RFC 9449). */
      readonly error:
        "invalid_client" | "invalid_dpop_proof" | "temporarily_unavailable";
      /** The `error_description`. */
      readonly description: string;
      /** Why, for your logs: never sent. */
      readonly reason: TokenRefusal;
      /** Whether the client used `Authorization: Basic`, so a 401 carries `WWW-Authenticate: Basic`. */
      readonly basic: boolean;
    };

/** What `issueClientSecret()` answers. */
export interface IssuedClientSecret {
  /** The secret, 32 random bytes as base64url: show it to the partner once, and never store it. */
  readonly secret: string;
  /** The credential to store in `clientAuth.secrets`: its key id and the secret's SHA-256. */
  readonly credential: {
    /** Its key id, new and random unless one was given. */
    readonly keyId: string;
    /** The secret's SHA-256, hexadecimal. */
    readonly sha256: string;
    /** Accepted from (ms since the epoch), when given. */
    readonly notBefore?: number;
    /** Accepted until, when given. */
    readonly notAfter?: number;
  };
}

/** What `partnerVerification()` makes. */
export interface PartnerVerification {
  /**
   * Middleware that checks each partner call in a fixed order (the token,
   * the client, the floor, the address, the certificate binding, DPoP, the
   * request signature, then the replay claims) and refuses the first that
   * fails with problem+json. A call that passes goes on, and
   * {@link partnerOf} reads what was verified.
   *
   * With `components`, the routes it is mounted on also require those in
   * every call's signature, besides the client's own (`@method`,
   * `@target-uri`, `content-digest` and `content-type` with a body, and the
   * client's `components`), and refuse a client that does not sign as
   * `signature-components`. Checked once, here: a `ConfigError` for a name
   * that is not a lower-case field name or a derived component.
   */
  readonly requests: (options?: {
    /**
     * Components every call's signature must cover there, besides the
     * client's own (such as `"idempotency-key"` or `"@query"`). Default:
     * none. At most 16.
     */
    readonly components?: readonly string[];
  }) => (
    req: BunRequest,
    res: BunResponse,
    next: NextFunction,
  ) => Promise<void>;
  /**
   * Authenticates the client asking the token endpoint for a token, by the
   * one method its policy names, and checks its DPoP proof when its tokens
   * are bound by DPoP. Nothing is written: the answer is the client or the
   * refusal. Throws a `ConfigError` without the `tokenEndpoint` option.
   */
  readonly authenticateClient: (
    req: BunRequest,
  ) => Promise<ClientAuthentication>;
  /**
   * The token endpoint's handler: authenticates the client, answers a
   * refusal as RFC 6749's JSON (`{ error, error_description }`) with
   * `Cache-Control: no-store`, and otherwise answers what `issue` returns,
   * the token you mint for the client: JSON members, a member that is
   * `undefined` (`cnf: confirmation` with no binding) left out.
   */
  readonly tokenEndpoint: (
    issue: (
      client: AuthenticatedClient,
      req: BunRequest,
    ) =>
      | { readonly [member: string]: JsonValue | undefined }
      | Promise<{ readonly [member: string]: JsonValue | undefined }>,
  ) => (req: BunRequest, res: BunResponse, next: NextFunction) => Promise<void>;
}

/**
 * The gateway's partner settings, kept in the security store beside the
 * clients (`partnerRegistry().putSettings()`): the options of
 * `partnerVerification()` that belong to the deployment rather than to a
 * client, so `partnerVerification({ ...settings, clients, token, replay })`
 * takes them as they are.
 */
export interface PartnerSettings {
  /** The origin partners address and sign, such as `"https://api.example.com"`. */
  readonly publicOrigin: string;
  /** The token endpoint's URL as partners call it, such as `"https://api.example.com/oauth/token"`. Default: none. */
  readonly tokenEndpoint?: string;
  /** The proxies whose `X-Forwarded-For` counts: at most 20 addresses and ranges. Default: none. */
  readonly proxies?: readonly string[];
  /** When the floor is enforced: `"production"`, `"always"` or `"off"`. Default: `"production"`. */
  readonly floor?: "production" | "always" | "off";
  /**
   * Where the client certificate comes from: the trusted proxy's header that
   * @bunnery/common's `forwardedClientCertificate({ from, proxies })` reads
   * before `requests()` and the token endpoint, as a preset (`"envoy"`,
   * `"nginx"`, `"rfc9440"`, …) or a header of your own. Default: none, and
   * the control plane refuses to remove it while a client relies on a
   * client certificate.
   */
  readonly certificate?: {
    /** The proxy's convention, or the header the certificate travels in. */
    readonly from:
      | ForwardedCertificatePreset
      | {
          /** The header's name, lower-case. */
          readonly header: string;
          /** Whether it carries the certificate's SHA-256 thumbprint rather than the certificate. Default: the certificate. */
          readonly thumbprint?: true;
        };
  };
}

/** Who changes a partner document, and why: kept with it. */
export interface PartnerChange {
  /** Write only over this store revision; `null` writes only a document that does not exist yet. */
  readonly ifRevision: number | null;
  /** Who made the change: an operator, a service or a script, 1 to 200 characters. */
  readonly by: string;
  /** Why, 1 to 500 characters. */
  readonly reason: string;
}

/** What a write to the registry answers. */
export type PartnerWrite =
  | {
      /** Written. */
      readonly ok: true;
      /** The document's new store revision: the client's `revision` from now on. */
      readonly revision: number;
    }
  | {
      /** Refused: the stored revision is not `ifRevision`. */
      readonly ok: false;
      /** The revision stored now; `undefined` when the document does not exist. */
      readonly revision: number | undefined;
    };

/**
 * A partner client's sealed signing secret that did not open, so it is
 * answered as a credential that is never live and a call signed with it
 * is refused as `signature-unknown-key`.
 */
export interface UnreadablePartnerSecret {
  /** The client. */
  readonly clientId: string;
  /** The secret's key id, as the partner names it. */
  readonly keyId: string;
  /** Why: `"unknown-key"`, the store's sealing key is not in its ring; `"auth"`, the value was changed or sealed for another place. */
  readonly reason: "unknown-key" | "auth";
  /** The id of the sealing key the value names, when it names one. */
  readonly sealingKeyId: string | undefined;
  /** When it was first seen, in milliseconds since the epoch. */
  readonly since: number;
}

/** Options of `partnerRegistry()`. */
export interface PartnerRegistryOptions {
  /**
   * The security store the clients and settings are kept in (`./store`).
   * A store built with `sealedFields()` keeps every HMAC signing secret
   * sealed at rest.
   */
  readonly store: SecurityStoreDriver;
  /** How often the change feed is read when the store does not push it, in milliseconds. Default 250. */
  readonly pollIntervalMs?: number;
  /** Where to log: any logger @bunnery/common's `resolveLogger` takes. Default: @bunnery/common's logger. */
  readonly logger?: LoggerLike;
  /**
   * The engine (`createSecurity()`) that raises the
   * `partners.sealed-unreadable` warning while a sealed signing secret does
   * not open: in its `status().warnings`, so in the agent's heartbeat, and
   * raised again each minute while any is unreadable. Without it, or with
   * an engine that has no `reportWarning`, the secret is only logged.
   */
  readonly security?: Pick<Security, "reportWarning">;
}

/** The partner clients and settings kept in a security store. */
export interface PartnerRegistry {
  /**
   * The client `clientId`, or `undefined`: what `partnerVerification({
   * clients })` takes. Answered from memory, read from the store again
   * once the change feed names the client.
   */
  readonly clients: (clientId: string) => Promise<PartnerClient | undefined>;
  /** The gateway's settings, or `undefined` when none are stored. */
  readonly settings: () => Promise<PartnerSettings | undefined>;
  /**
   * Stores a client after checking its rules, and that none of its key ids
   * was ever the id of another kind of credential of the client. Its
   * `revision` is ignored: the store's revision becomes it. Throws a
   * `ConfigError` for a client or a change it refuses.
   */
  readonly put: (
    client: Omit<PartnerClient, "revision"> & {
      /** Ignored: the store's revision becomes the client's. */
      readonly revision?: number | string;
    },
    change: PartnerChange,
  ) => Promise<PartnerWrite>;
  /** Deletes the client `clientId` if its store revision is `ifRevision`; whether it did. */
  readonly remove: (clientId: string, ifRevision: number) => Promise<boolean>;
  /** Stores the gateway's settings after checking them. Throws a `ConfigError` for settings it refuses. */
  readonly putSettings: (
    settings: PartnerSettings,
    change: PartnerChange,
  ) => Promise<PartnerWrite>;
  /** The sealed signing secrets that did not open when last read, each logged once. */
  readonly unreadable: () => readonly UnreadablePartnerSecret[];
  /** Stops following the change feed. Idempotent; `clients` and `settings` then throw. */
  readonly close: () => void;
}
