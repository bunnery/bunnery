/** `./partners`' public types, in one module. */
import type { BunRequest, BunResponse, NextFunction } from "@bunnery/common";
import type { ReplayStore } from "@bunnery/signatures";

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
}

/** What `partnerVerification()` makes. */
export interface PartnerVerification {
  /**
   * Middleware that checks each partner call in a fixed order (the token,
   * the client, the floor, the address, the certificate binding, DPoP, the
   * request signature, then the replay claims) and refuses the first that
   * fails with problem+json. A call that passes goes on, and
   * {@link partnerOf} reads what was verified.
   */
  readonly requests: () => (
    req: BunRequest,
    res: BunResponse,
    next: NextFunction,
  ) => Promise<void>;
}
