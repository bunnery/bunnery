/**
 * The partner routes' wire types (`/partners/*`): a client as the API shows
 * it (its credentials by key id and dates, never a secret, a hash or a
 * sealed value), the gateway settings, a secret shown once, a certificate's
 * facts and the signature-base tool's answer.
 */

/** A credential as the API shows it: which one, and when it is live. */
export interface PartnerCredentialDto {
  /** Its key id, as the partner names it. */
  readonly keyId: string;
  /** Milliseconds since the epoch before which it is not accepted; absent: from the start. */
  readonly notBefore?: number;
  /** Milliseconds since the epoch from which it is no longer accepted; absent: until it is revoked. */
  readonly notAfter?: number;
  /** Milliseconds since the epoch when it was first stored; absent for one stored before this was recorded. */
  readonly registeredAt?: number;
  /**
   * When a call or a token request last matched it, to the start of the
   * minute, hour or day the analytics counted it in (the last 90 days);
   * absent when it was not seen, or the store keeps no analytics.
   */
  readonly lastUsedAt?: number;
  /** Set on a sealed signing secret that does not open: it is never live, and is revoked or reissued. */
  readonly unreadable?: true;
}

/** An Ed25519 public key as a JWK. */
export interface PartnerJwkDto {
  /** `"OKP"`. */
  readonly kty: "OKP";
  /** `"Ed25519"`. */
  readonly crv: "Ed25519";
  /** The public key, base64url. */
  readonly x: string;
}

/** A partner client as the API shows it. */
export interface PartnerClientDto {
  /** The OAuth `client_id`. */
  readonly id: string;
  /** The partner it belongs to, when it names one. */
  readonly partner?: string;
  /** Whether it may call. */
  readonly active: boolean;
  /** How it authenticates at the token endpoint. */
  readonly clientAuth:
    | {
        /** A secret the server made. */
        readonly method: "client_secret";
        /** Its live secrets. */
        readonly secrets: readonly PartnerCredentialDto[];
      }
    | {
        /** A JWT signed with its key. */
        readonly method: "private_key_jwt";
        /** Its public keys. */
        readonly keys: readonly (PartnerCredentialDto & {
          /** The key. */
          readonly jwk: PartnerJwkDto;
        })[];
      }
    | {
        /** A registered client certificate. */
        readonly method: "tls_client_auth";
        /** Its certificates' thumbprints. */
        readonly thumbprints: readonly (PartnerCredentialDto & {
          /** The SHA-256 of the certificate's DER, base64url. */
          readonly thumbprint: string;
        })[];
      };
  /** How its calls are signed. */
  readonly requestSigning:
    | {
        /** Not signed. */
        readonly alg: "off";
      }
    | {
        /** With a secret the server made. */
        readonly alg: "hmac-sha256";
        /** Its live secrets. */
        readonly secrets: readonly PartnerCredentialDto[];
        /** The `tag` that picks the signature, when set. */
        readonly tag?: string;
        /** Components a signature must cover besides the defaults. */
        readonly components?: readonly string[];
      }
    | {
        /** With its Ed25519 key. */
        readonly alg: "ed25519";
        /** Its public keys. */
        readonly keys: readonly (PartnerCredentialDto & {
          /** The key. */
          readonly jwk: PartnerJwkDto;
        })[];
        /** The `tag` that picks the signature, when set. */
        readonly tag?: string;
        /** Components a signature must cover besides the defaults. */
        readonly components?: readonly string[];
      };
  /** What its tokens are bound to. */
  readonly tokenBinding: {
    /** `"none"`, `"certificate"` or `"dpop"`. */
    readonly mode: "none" | "certificate" | "dpop";
    /** A token issued before it is refused once binding is required. */
    readonly since?: number;
  };
  /** The addresses and ranges it may call from; empty means any. */
  readonly ipAllowlist: readonly string[];
  /** Who made the last change. */
  readonly changedBy?: string;
  /** Why. */
  readonly changeReason?: string;
  /**
   * When this client last made a call that verified (signed, where the
   * client signs its calls), to the start of the minute, hour or day the
   * analytics counted it in (the last 90 days); token requests are not
   * counted. Absent when it was not seen, or the store keeps no analytics.
   */
  readonly lastUsedAt?: number;
  /** Its store revision, for the next write. */
  readonly revision: number;
}

/** The gateway's partner settings as the API shows and takes them. */
export interface PartnerSettingsDto {
  /** The origin partners address and sign. */
  readonly publicOrigin: string;
  /** The token endpoint's URL as partners call it. */
  readonly tokenEndpoint?: string;
  /** The proxies whose `X-Forwarded-For` counts. */
  readonly proxies?: readonly string[];
  /** When the floor is enforced. */
  readonly floor?: "production" | "always" | "off";
  /** Where the client certificate comes from: a proxy's convention or a header. */
  readonly certificate?: {
    /** A preset (`"envoy"`, `"nginx"`, …) or `{ header, thumbprint? }`. */
    readonly from:
      | "rfc9440"
      | "envoy"
      | "aws-alb"
      | "gcp"
      | "nginx"
      | "cloudflare"
      | "traefik"
      | {
          /** The header's name, lower-case. */
          readonly header: string;
          /** Whether it carries the thumbprint rather than the certificate. */
          readonly thumbprint?: true;
        };
  };
  /** Who made the last change. */
  readonly changedBy?: string;
  /** Why. */
  readonly changeReason?: string;
  /** The store revision, for the next write; `null` when none are stored. */
  readonly revision: number | null;
}

/** A secret the server made, shown this once. */
export interface IssuedPartnerSecretDto {
  /** Its new key id. */
  readonly keyId: string;
  /** The secret, base64url: give it to the partner now; it is never shown again. */
  readonly secret: string;
  /** What it is: the token endpoint's client secret or the HMAC request-signing secret. */
  readonly use: "client" | "signing";
  /** The client after the change. */
  readonly client: PartnerClientDto;
}

/** A certificate's facts, before it is registered. */
export interface PartnerCertificateInfoDto {
  /** The SHA-256 of its DER, base64url: what `tls_client_auth` and certificate binding compare. */
  readonly thumbprint: string;
  /** Its subject. */
  readonly subject: string;
  /** Its issuer. */
  readonly issuer: string;
  /** When it starts being valid, in milliseconds since the epoch. */
  readonly notBefore: number;
  /** When it stops being valid, in milliseconds since the epoch. */
  readonly notAfter: number;
}

/** The signature-base tool's answer. */
export interface SignatureBaseResultDto {
  /** Whether the base was built. */
  readonly ok: boolean;
  /** The signature base the server builds for the request (RFC 9421 §2.5), when `ok`. */
  readonly base?: string;
  /** The signature's label in `Signature-Input`, when `ok`. */
  readonly label?: string;
  /** The components it covers, in order, when `ok`. */
  readonly components?: readonly string[];
  /** Why it was not built, when not `ok`. */
  readonly error?: string;
}

/** The overlaps a rotation offers, in days. */
const OVERLAP_DAYS: readonly (1 | 7 | 30)[] = [1, 7, 30];

/** The partner routes' limits. */
export const PARTNER_API_LIMITS = /* @__PURE__ */ Object.freeze({
  /** The longest PEM a key or certificate route takes, in characters. */
  maxPem: 16_384,
  /** The most headers the signature-base tool takes. */
  maxHeaders: 100,
  /** The longest header value it takes, in characters. */
  maxHeaderValue: 8_192,
  /** The overlaps a rotation offers, in days. */
  overlapDays: OVERLAP_DAYS,
});
