/**
 * The partner routes' schemas: what `/partners/*` takes and answers, in
 * the management API's documents. A client's credentials are answered by
 * key id and dates; a secret only once, when it is made.
 */
import type {
  IssuedPartnerSecretDto,
  PartnerCertificateInfoDto,
  PartnerClientDto,
  PartnerCredentialDto,
  PartnerJwkDto,
  PartnerSettingsDto,
  SignatureBaseResultDto,
} from "./contract/partners";
import type { JsonValue } from "@bunnery/contract";
import type { Infer, JsonSchema, Schema } from "./schema";
import { ConfigError } from "@bunnery/common";
import {
  CERTIFICATE_PRESETS,
  readCertificateSource,
} from "../partners/registry";
import { PARTNER_API_LIMITS } from "./contract/partners";
import { s } from "./schema";
import { page } from "./schemas";

/** A client id, as `client_id` names it. */
const ClientId = s.string({
  min: 1,
  max: 256,
  pattern: /^[\x21-\x7E]{1,256}$/,
  description: "the OAuth client_id: printable ASCII, no spaces",
});

/** A key id. */
const KeyId = s.string({
  min: 1,
  max: 64,
  pattern: /^[\w.-]{1,64}$/,
  description: "letters, digits, _, . and -",
});

/** A time, in milliseconds since the epoch. */
const Time = s.int({ min: 0 });

/** Why, for the audit log. */
const Reason = s.string({
  min: 1,
  max: 500,
  description: "why, for the audit log",
});

/** A revision to write over, or `null` for one that does not exist yet. */
const Revision = s.nullable(s.int({ min: 0 }));

/** A rotation's overlap, in days. */
const OverlapDays = s.intEnum(
  PARTNER_API_LIMITS.overlapDays,
  "how long the credentials it replaces stay live, in days",
);

/** An Ed25519 public JWK. */
const Jwk: Schema<PartnerJwkDto> = s.object({
  kty: s.enum(["OKP"]),
  crv: s.enum(["Ed25519"]),
  x: s.string({ min: 43, max: 43, pattern: /^[\w-]{43}$/ }),
});

/** A credential's public facts. */
const credential = {
  keyId: KeyId,
  notBefore: s.optional(Time),
  notAfter: s.optional(Time),
  registeredAt: s.optional(Time),
  lastUsedAt: s.optional(Time),
  unreadable: s.optional(
    s.checked<true>(
      {
        const: true,
        description: "a sealed signing secret that does not open",
      },
      (value): value is true => value === true,
    ),
  ),
} as const;

/** A credential. */
const Credential: Schema<PartnerCredentialDto> = s.object(credential);

/** A thumbprint: the SHA-256 of a certificate's DER, base64url. */
const Thumbprint = s.string({ min: 43, max: 43, pattern: /^[\w-]{43}$/ });

/** The components a signature must cover besides the defaults. */
const Components = s.array(s.string({ min: 1, max: 200 }), 20);

/** A signature's `tag`. */
const Tag = s.string({ min: 1, max: 64 });

/** A client as the API answers it. */
export const PartnerClient: Schema<PartnerClientDto> = s.object({
  id: ClientId,
  partner: s.optional(s.string({ min: 1, max: 256 })),
  active: s.boolean(),
  clientAuth: s.oneOf("method", {
    client_secret: s.object({
      method: s.enum(["client_secret"]),
      secrets: s.array(Credential, 3),
    }),
    private_key_jwt: s.object({
      method: s.enum(["private_key_jwt"]),
      keys: s.array(s.object({ ...credential, jwk: Jwk }), 3),
    }),
    tls_client_auth: s.object({
      method: s.enum(["tls_client_auth"]),
      thumbprints: s.array(
        s.object({ ...credential, thumbprint: Thumbprint }),
        3,
      ),
    }),
  }),
  requestSigning: s.oneOf("alg", {
    off: s.object({ alg: s.enum(["off"]) }),
    "hmac-sha256": s.object({
      alg: s.enum(["hmac-sha256"]),
      secrets: s.array(Credential, 3),
      tag: s.optional(Tag),
      components: s.optional(Components),
    }),
    ed25519: s.object({
      alg: s.enum(["ed25519"]),
      keys: s.array(s.object({ ...credential, jwk: Jwk }), 3),
      tag: s.optional(Tag),
      components: s.optional(Components),
    }),
  }),
  tokenBinding: s.object({
    mode: s.enum(["none", "certificate", "dpop"]),
    since: s.optional(Time),
  }),
  ipAllowlist: s.array(s.string({ min: 1, max: 64 }), 1_000),
  changedBy: s.optional(s.string()),
  changeReason: s.optional(s.string()),
  lastUsedAt: s.optional(Time),
  revision: s.int({ min: 0 }),
});

/** A page of clients. */
export const PartnerClients = page(PartnerClient);

/** `:id`. */
export const PartnerClientParams = s.object({ id: ClientId });

/** `:id` and `:keyId`. */
export const PartnerCredentialParams = s.object({ id: ClientId, keyId: KeyId });

/** A page's query. */
export const PartnerListQuery = s.query({
  limit: s.optional(s.int({ min: 1, max: 200 })),
  cursor: s.optional(s.string({ max: 200 })),
});

/** `DELETE /partners/clients/:id`'s query. */
export const PartnerDeleteQuery = s.query({
  revision: s.int({ min: 0 }),
  reason: s.string({ min: 1, max: 500 }),
});

/** A public key or certificate entry given with a client. */
const KeyInput = s.object({
  keyId: s.optional(KeyId),
  jwk: Jwk,
  notBefore: s.optional(Time),
  notAfter: s.optional(Time),
});

/** A thumbprint entry given with a client. */
const ThumbprintInput = s.object({
  keyId: s.optional(KeyId),
  thumbprint: Thumbprint,
  notBefore: s.optional(Time),
  notAfter: s.optional(Time),
});

/** The client a `PUT` takes: secrets are never sent, the server makes them. */
const ClientInput = s.object({
  partner: s.optional(s.string({ min: 1, max: 256 })),
  active: s.boolean(),
  clientAuth: s.oneOf("method", {
    client_secret: s.object({ method: s.enum(["client_secret"]) }),
    private_key_jwt: s.object({
      method: s.enum(["private_key_jwt"]),
      keys: s.array(KeyInput, 3),
    }),
    tls_client_auth: s.object({
      method: s.enum(["tls_client_auth"]),
      thumbprints: s.array(ThumbprintInput, 3),
    }),
  }),
  requestSigning: s.oneOf("alg", {
    off: s.object({ alg: s.enum(["off"]) }),
    "hmac-sha256": s.object({
      alg: s.enum(["hmac-sha256"]),
      tag: s.optional(Tag),
      components: s.optional(Components),
    }),
    ed25519: s.object({
      alg: s.enum(["ed25519"]),
      keys: s.array(KeyInput, 3),
      tag: s.optional(Tag),
      components: s.optional(Components),
    }),
  }),
  tokenBinding: s.object({
    mode: s.enum(["none", "certificate", "dpop"]),
    since: s.optional(Time),
  }),
  ipAllowlist: s.array(s.string({ min: 1, max: 64 }), 1_000),
});

/** The client a `PUT` takes. */
export type PartnerClientInput = Infer<typeof ClientInput>;

/** `PUT /partners/clients/:id`. */
export const PartnerClientBody = s.object({
  client: ClientInput,
  revision: Revision,
  reason: Reason,
});

/** A secret made now, shown once. */
const IssuedSecret = s.object({
  keyId: KeyId,
  secret: s.string({ description: "base64url: shown this once" }),
  use: s.enum(["client", "signing"]),
});

/** What a client write answers: the client, and any secret it made (shown once). */
export const PartnerClientWrite = s.object({
  client: PartnerClient,
  issued: s.array(IssuedSecret, 2),
});

/** `POST /partners/clients/:id/secrets`. */
export const PartnerSecretBody = s.object({
  use: s.enum(["client", "signing"]),
  overlapDays: s.optional(OverlapDays),
  reason: Reason,
});

/** A secret made now. */
export const IssuedPartnerSecret: Schema<IssuedPartnerSecretDto> = s.object({
  keyId: KeyId,
  secret: s.string({ description: "base64url: shown this once" }),
  use: s.enum(["client", "signing"]),
  client: PartnerClient,
});

/** `POST …/secrets/:keyId/revoke` and other reasoned changes. */
export const PartnerReasonBody = s.object({ reason: Reason });

/** A PEM. */
const Pem = s.string({
  min: 1,
  max: PARTNER_API_LIMITS.maxPem,
  description: "PEM text",
});

/** `POST /partners/clients/:id/keys`. */
export const PartnerKeyBody = s.object({
  use: s.enum(["assertion", "signing"]),
  jwk: s.optional(Jwk),
  pem: s.optional(Pem),
  keyId: s.optional(KeyId),
  overlapDays: s.optional(OverlapDays),
  reason: Reason,
});

/** `POST /partners/clients/:id/certificates`. */
export const PartnerCertificateBody = s.object({
  pem: Pem,
  keyId: s.optional(KeyId),
  overlapDays: s.optional(OverlapDays),
  reason: Reason,
});

/** `POST /partners/certificates/thumbprint`. */
export const PartnerPemBody = s.object({ pem: Pem });

/** A certificate's facts. */
export const PartnerCertificateInfo: Schema<PartnerCertificateInfoDto> =
  s.object({
    thumbprint: Thumbprint,
    subject: s.string(),
    issuer: s.string(),
    notBefore: Time,
    notAfter: Time,
  });

/** Where the client certificate comes from, documented. */
const CERTIFICATE_FROM: JsonSchema = {
  oneOf: [
    { type: "string", enum: [...CERTIFICATE_PRESETS] },
    {
      type: "object",
      properties: {
        header: {
          type: "string",
          minLength: 1,
          maxLength: 100,
          description: "the header's name, lower-case",
        },
        thumbprint: { const: true },
      },
      required: ["header"],
      additionalProperties: false,
    },
  ],
};

/** Whether `from` is a certificate source's `from` the registry takes. */
function isCertificateFrom(
  from: JsonValue,
): from is NonNullable<PartnerSettingsDto["certificate"]>["from"] {
  try {
    readCertificateSource({ from });
    return true;
  } catch (error) {
    if (error instanceof ConfigError) return false;
    throw error;
  }
}

/** Where the client certificate comes from, as the API answers it. */
const CertificateSource = s.object({
  from: s.checked(CERTIFICATE_FROM, isCertificateFrom),
});

/** Where the client certificate comes from, as a write gives it: the registry checks it. */
const CertificateSourceIn = s.object({
  from: s.documented(
    s.json("a preset or { header, thumbprint? }"),
    CERTIFICATE_FROM,
  ),
});

/** The settings' fields. */
const settings = {
  publicOrigin: s.string({ min: 1, max: 2_000 }),
  tokenEndpoint: s.optional(s.string({ min: 1, max: 2_000 })),
  proxies: s.optional(s.array(s.string({ min: 1, max: 64 }), 20)),
  floor: s.optional(s.enum(["production", "always", "off"])),
  certificate: s.optional(CertificateSource),
} as const;

/** The settings as the API answers them. */
export const PartnerSettings: Schema<PartnerSettingsDto> = s.object({
  ...settings,
  changedBy: s.optional(s.string()),
  changeReason: s.optional(s.string()),
  revision: s.nullable(s.int({ min: 0 })),
});

/** `PUT /partners/settings`. */
export const PartnerSettingsBody = s.object({
  settings: s.object({
    ...settings,
    certificate: s.optional(CertificateSourceIn),
  }),
  revision: Revision,
  reason: Reason,
});

/** `POST /partners/signature-base`. */
export const SignatureBaseBody = s.object({
  method: s.string({ min: 1, max: 20 }),
  url: s.string({
    min: 1,
    max: 8_000,
    description: "the URL the partner signed: the public one",
  }),
  headers: s.record(
    s.string({ max: PARTNER_API_LIMITS.maxHeaderValue }),
    PARTNER_API_LIMITS.maxHeaders,
  ),
  label: s.optional(s.string({ min: 1, max: 64 })),
});

/** The signature-base tool's answer. */
export const SignatureBaseResult: Schema<SignatureBaseResultDto> = s.object({
  ok: s.boolean(),
  base: s.optional(s.string()),
  label: s.optional(s.string()),
  components: s.optional(s.array(s.string(), 100)),
  error: s.optional(s.string()),
});

/** The unreadable signing secrets. */
export const PartnerUnreadable = s.object({
  items: s.array(
    s.object({
      clientId: ClientId,
      keyId: KeyId,
      reason: s.enum(["unknown-key", "auth"]),
      sealingKeyId: s.optional(s.string()),
      since: Time,
    }),
    10_000,
  ),
});
