/**
 * The token endpoint's client authentication: which client is asking for a
 * token, proved by the one method its policy names, and what the token must
 * be bound to. The token itself stays the app's to mint.
 */
import type { BunRequest, BunResponse, NextFunction } from "@bunnery/common";
import type { ReplayStore } from "@bunnery/signatures";
import type { CompiledClient, CompiledClients } from "./compile";
import type {
  AuthenticatedClient,
  ClientAuthentication,
  PartnerClient,
  TokenRefusal,
} from "./types";
import { createHash, KeyObject, timingSafeEqual } from "node:crypto";
import { parseJson, readError } from "@bunnery/contract";
import type { JsonValue } from "@bunnery/contract";
import { isJsonObject } from "../policy/unchecked";
import { ConfigError } from "@bunnery/common";
import {
  verifyClientAssertion,
  verifyDpopProof,
} from "@bunnery/signatures/server";
import { parseAddress } from "../ip/address";
import { clientCertificate } from "./certificate";
import type { Recording } from "./recording";

/** The client and the address, once a token request reached them. */
interface Seen {
  /** The client. */
  client: PartnerClient | undefined;
  /** Its address. */
  address: string | undefined;
}

/** RFC 7523's `client_assertion_type` for a JWT. */
export const JWT_BEARER =
  "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";

/** How long a DPoP `jti` is kept: the proof's window (300 s) and the skew (30 s). */
const DPOP_JTI_TTL_MS = 330_000;

/** The clock difference a client assertion's `exp` is allowed, in milliseconds. */
const ASSERTION_SKEW_MS = 30_000;

/** The least time between two logs of the replay store failing. */
const STORE_LOG_INTERVAL_MS = 10_000;

/** Seconds a client is told to wait when the replay store is down. */
const RETRY_AFTER_SECONDS = 5;

/** The most bytes of a token request's form read. */
const MAX_FORM_BYTES = 16_384;

/** What each refusal answers, before any reason is appended. */
const REFUSALS: Record<
  TokenRefusal,
  {
    readonly status: 400 | 401 | 503;
    readonly error: ClientAuthenticationFailure["error"];
    readonly description: string;
  }
> = {
  "client-auth-ambiguous": {
    status: 401,
    error: "invalid_client",
    description: "Exactly one client authentication method is allowed.",
  },
  "client-unknown": {
    status: 401,
    error: "invalid_client",
    description: "Unknown client.",
  },
  "client-inactive": {
    status: 401,
    error: "invalid_client",
    description: "Unknown client.",
  },
  "client-below-floor": {
    status: 401,
    error: "invalid_client",
    description: "Client authentication failed.",
  },
  "address-not-allowed": {
    status: 401,
    error: "invalid_client",
    description: "This client may not call from this address.",
  },
  "client-method-not-allowed": {
    status: 401,
    error: "invalid_client",
    description: "This client must authenticate with another method.",
  },
  "client-secret-invalid": {
    status: 401,
    error: "invalid_client",
    description: "The client secret is missing or not valid.",
  },
  "assertion-invalid": {
    status: 401,
    error: "invalid_client",
    description: "The client assertion is not valid.",
  },
  "assertion-replay": {
    status: 401,
    error: "invalid_client",
    description: "The client assertion's jti was already used.",
  },
  "certificate-missing": {
    status: 401,
    error: "invalid_client",
    description: "The client certificate is missing or not registered.",
  },
  "certificate-unknown": {
    status: 401,
    error: "invalid_client",
    description: "The client certificate is missing or not registered.",
  },
  "dpop-invalid": {
    status: 400,
    error: "invalid_dpop_proof",
    description: "The DPoP proof is not valid.",
  },
  "dpop-replay": {
    status: 400,
    error: "invalid_dpop_proof",
    description: "The DPoP proof's jti was already used.",
  },
  "replay-store-unavailable": {
    status: 503,
    error: "temporarily_unavailable",
    description:
      "The server cannot check for replayed requests right now. Try again shortly.",
  },
};

/** A refusal, as {@link ClientAuthentication} carries it. */
type ClientAuthenticationFailure = Extract<ClientAuthentication, { ok: false }>;

/** What the authenticator shares with the call checks. */
export interface AuthenticatorContext {
  /** The client callback. */
  readonly clients: (
    clientId: string,
  ) =>
    | PartnerClient
    | undefined
    | null
    | Promise<PartnerClient | undefined | null>;
  /** The compiled clients, shared with the call checks. */
  readonly compiled: CompiledClients;
  /** The replay store. */
  readonly replay: ReplayStore;
  /** The token endpoint's URL, or `undefined` when none was given. */
  readonly tokenEndpoint: string | undefined;
  /** Whether the floor is enforced. */
  readonly enforceFloor: boolean;
  /** Whether descriptions say only the default text. */
  readonly uniform: boolean;
  /** The client's address. */
  readonly addressOf: (req: BunRequest) => string;
  /** The body's bytes. */
  readonly bodyOf: (req: BunRequest) => Promise<Uint8Array | undefined>;
  /** Called once per compiled client refused for the floor. */
  readonly onBelowFloor: (req: BunRequest, client: CompiledClient) => void;
  /** Where refusals are recorded, when they are. */
  readonly recording: Recording | undefined;
}

/** A refusal with its reason appended to the description, unless uniform. */
function failure(
  reason: TokenRefusal,
  uniform: boolean,
  basic: boolean,
  why?: string,
): ClientAuthenticationFailure {
  const entry = REFUSALS[reason];
  return {
    ok: false,
    status: entry.status,
    error: entry.error,
    description:
      why === undefined || uniform
        ? entry.description
        : `${entry.description.slice(0, -1)}: ${why}.`,
    reason,
    basic: basic && entry.status === 401,
  };
}

/** The method a `client_secret` or `private_key_jwt` name stands for, as text. */
function methodText(method: CompiledClient["authMethod"]): string {
  if (method === "client_secret") return "a client secret";
  if (method === "private_key_jwt") return "a signed client assertion";
  return "a registered client certificate";
}

/** `Authorization: Basic`'s id and secret, form-decoded (RFC 6749 §2.3.1), or `undefined`. */
function basicOf(
  field: string | null,
): { readonly id: string; readonly secret: string } | undefined | null {
  if (field === null) return undefined;
  const space = field.indexOf(" ");
  if (space <= 0 || field.slice(0, space).toLowerCase() !== "basic")
    return undefined;
  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.fromBase64(field.slice(space + 1).trim()),
    );
  } catch {
    return null;
  }
  const colon = decoded.indexOf(":");
  if (colon < 0) return null;
  try {
    return {
      id: decodeURIComponent(decoded.slice(0, colon).replaceAll("+", " ")),
      secret: decodeURIComponent(decoded.slice(colon + 1).replaceAll("+", " ")),
    };
  } catch {
    return null;
  }
}

/** The `sub` of a JWT, read without checking it: only to find the client the check is then run for. */
function unverifiedSubject(jwt: string): string | undefined {
  const first = jwt.indexOf(".");
  const second = jwt.indexOf(".", first + 1);
  if (first < 0 || second < 0) return undefined;
  try {
    const claims = parseJson(
      new TextDecoder().decode(
        Uint8Array.fromBase64(jwt.slice(first + 1, second), {
          alphabet: "base64url",
        }),
      ),
    );
    return isJsonObject(claims) && typeof claims.sub === "string"
      ? claims.sub
      : undefined;
  } catch {
    return undefined;
  }
}

/** Whether a compact JWS's payload carries `ath`; a proof that fails to parse is the verifier's to refuse. */
function hasAth(proof: string): boolean {
  const first = proof.indexOf(".");
  const second = proof.indexOf(".", first + 1);
  if (first < 0 || second < 0) return false;
  try {
    const claims = parseJson(
      new TextDecoder().decode(
        Uint8Array.fromBase64(proof.slice(first + 1, second), {
          alphabet: "base64url",
        }),
      ),
    );
    return claims !== null && typeof claims === "object" && "ath" in claims;
  } catch {
    return false;
  }
}

/** The replay key of `value` for `kind` and a client. */
function replayKey(
  kind: "jwt" | "dpop",
  clientId: string,
  value: string,
): string {
  return `${kind}:${clientId}:${createHash("sha256").update(value).digest("base64url")}`;
}

/** Whether a credential is live at `now`. */
const live = (
  credential: { readonly notBefore: number; readonly notAfter: number },
  now: number,
): boolean => now >= credential.notBefore && now < credential.notAfter;

/** Builds `authenticateClient(req)` and `tokenEndpoint(issue)` over the shared context. */
export function createAuthenticator(context: AuthenticatorContext): {
  readonly authenticateClient: (
    req: BunRequest,
  ) => Promise<ClientAuthentication>;
  readonly tokenEndpoint: (
    issue: (
      client: AuthenticatedClient,
      req: BunRequest,
    ) =>
      | { readonly [member: string]: JsonValue | undefined }
      | Promise<{ readonly [member: string]: JsonValue | undefined }>,
  ) => (req: BunRequest, res: BunResponse, next: NextFunction) => Promise<void>;
} {
  const {
    clients,
    compiled,
    replay,
    tokenEndpoint: endpoint,
    enforceFloor,
    uniform,
    addressOf,
    bodyOf,
    onBelowFloor,
    recording,
  } = context;
  let storeLoggedAt = -Infinity;

  const authenticate = async (
    req: BunRequest,
    seen: Seen | undefined,
  ): Promise<ClientAuthentication> => {
    if (endpoint === undefined)
      throw new ConfigError(
        "partnerVerification(): authenticateClient() needs the tokenEndpoint option, the URL partners request tokens from",
      );
    const basicField = req.getHeader("authorization");
    const basic = basicOf(basicField);
    const usedBasic = basic !== undefined;
    const fail = (reason: TokenRefusal, why?: string) =>
      failure(reason, uniform, usedBasic, why);
    if (basic === null)
      return fail(
        "client-secret-invalid",
        "the Basic credentials do not decode",
      );

    // 1. The client id, and exactly one method.
    const body = await bodyOf(req);
    if (body !== undefined && body.byteLength > MAX_FORM_BYTES)
      return fail("client-auth-ambiguous", "the request is too large");
    const form = new URLSearchParams(
      body === undefined ? "" : new TextDecoder().decode(body),
    );
    const formSecret = form.getAll("client_secret");
    const assertionType = form.getAll("client_assertion_type");
    const assertion = form.getAll("client_assertion");
    const formId = form.getAll("client_id");
    if (
      formSecret.length > 1 ||
      assertion.length > 1 ||
      assertionType.length > 1 ||
      formId.length > 1
    )
      return fail("client-auth-ambiguous", "a parameter is repeated");
    const presented =
      (usedBasic ? 1 : 0) +
      (formSecret.length === 1 ? 1 : 0) +
      (assertion.length === 1 || assertionType.length === 1 ? 1 : 0);
    if (presented > 1) return fail("client-auth-ambiguous");
    const certificate = clientCertificate(req);
    let method: CompiledClient["authMethod"];
    let clientId: string | undefined = formId[0];
    if (usedBasic) {
      method = "client_secret";
      if (clientId !== undefined && clientId !== basic.id)
        return fail(
          "client-auth-ambiguous",
          "client_id differs from the Basic credentials",
        );
      clientId = basic.id;
    } else if (formSecret.length === 1) {
      method = "client_secret";
    } else if (assertion.length === 1 || assertionType.length === 1) {
      method = "private_key_jwt";
      clientId ??=
        assertion.length === 1 ? unverifiedSubject(assertion[0]) : undefined;
    } else if (certificate !== undefined) {
      method = "tls_client_auth";
    } else {
      return fail(
        "client-auth-ambiguous",
        "no client authentication was presented",
      );
    }
    if (clientId === undefined || clientId.length === 0)
      return fail("client-auth-ambiguous", "client_id is missing");

    // 2. The client, live.
    const client = await clients(clientId);
    if (client === undefined || client === null || client.id !== clientId)
      return fail("client-unknown");
    const now = Date.now();
    const c = compiled.get(client, now);
    const address = addressOf(req);
    if (seen !== undefined) {
      seen.client = client;
      seen.address = address;
    }
    if (!c.active) return fail("client-inactive");

    // 3. The floor.
    if (enforceFloor && c.belowFloor) {
      onBelowFloor(req, c);
      return fail("client-below-floor");
    }

    // 4. The address.
    if (c.allowlist !== undefined) {
      const parsed = parseAddress(address);
      if (parsed === null || c.allowlist.match(parsed).length === 0)
        return fail("address-not-allowed");
    }

    // 5. The one method the policy names.
    if (method !== c.authMethod) {
      const refused = fail("client-method-not-allowed");
      return uniform
        ? refused
        : {
            ...refused,
            description: `This client must authenticate with ${methodText(c.authMethod)}.`,
          };
    }
    let keyId: string | undefined;
    let assertionJti: string | undefined;
    let assertionTtlMs = 0;
    if (method === "client_secret") {
      // 5a. Every live hash compared, each in constant time.
      const secret = usedBasic ? basic.secret : formSecret[0];
      const hash = createHash("sha256").update(secret).digest();
      for (const credential of c.credentials) {
        // A secret's credential holds its hash (compiled so).
        if (!(credential.key instanceof Uint8Array)) continue;
        const equal = timingSafeEqual(hash, credential.key);
        if (equal && live(credential, now) && keyId === undefined)
          keyId = credential.keyId;
      }
      if (keyId === undefined) return fail("client-secret-invalid");
    } else if (method === "private_key_jwt") {
      // 5b. The assertion.
      if (assertionType[0] !== JWT_BEARER)
        return fail(
          "assertion-invalid",
          "client_assertion_type is not the JWT bearer type",
        );
      if (assertion.length !== 1)
        return fail("assertion-invalid", "client_assertion is missing");
      const keys: { keyId: string; key: KeyObject }[] = [];
      for (const credential of c.credentials)
        // An assertion's credential holds its public key (compiled so).
        if (credential.key instanceof KeyObject && live(credential, now))
          keys.push({ keyId: credential.keyId, key: credential.key });
      const result = verifyClientAssertion(assertion[0], {
        clientId,
        audience: endpoint,
        keys,
        now,
      });
      if (!result.ok) return fail("assertion-invalid", result.reason);
      keyId = result.keyId;
      assertionJti = result.jti;
      assertionTtlMs = Math.max(
        1_000,
        result.exp * 1_000 + ASSERTION_SKEW_MS - now,
      );
    } else {
      // 5c. The certificate, registered and live.
      const thumbprint = certificate?.thumbprint;
      if (thumbprint === undefined) return fail("certificate-missing");
      for (const credential of c.credentials)
        if (credential.key === thumbprint && live(credential, now)) {
          keyId = credential.keyId;
          break;
        }
      if (keyId === undefined) return fail("certificate-unknown");
    }

    // 6. DPoP, when the client binds its tokens by DPoP.
    let confirmation: AuthenticatedClient["confirmation"];
    let dpopJti: string | undefined;
    if (c.binding === "dpop") {
      const proofs = req.getHeader("dpop");
      if (proofs === null || proofs.length === 0)
        return fail("dpop-invalid", "the DPoP header is missing");
      if (proofs.includes(","))
        return fail("dpop-invalid", "send one DPoP header");
      if (hasAth(proofs))
        return fail("dpop-invalid", "a proof at the token endpoint has no ath");
      const result = verifyDpopProof(proofs, {
        method: req.method,
        url: endpoint,
        now,
      });
      if (!result.ok) return fail("dpop-invalid", result.reason);
      confirmation = { jkt: result.jkt };
      dpopJti = result.jti;
    } else if (c.binding === "certificate") {
      // Bound to the certificate, the client authenticates by it (5c).
      const thumbprint = certificate?.thumbprint;
      if (thumbprint === undefined) return fail("certificate-missing");
      confirmation = { "x5t#S256": thumbprint };
    }

    // Last, the claims: a request that failed any check above claimed nothing.
    try {
      if (
        assertionJti !== undefined &&
        !(await replay.claim(
          replayKey("jwt", c.id, assertionJti),
          assertionTtlMs,
        ))
      )
        return fail("assertion-replay");
      if (
        dpopJti !== undefined &&
        !(await replay.claim(replayKey("dpop", c.id, dpopJti), DPOP_JTI_TTL_MS))
      )
        return fail("dpop-replay");
    } catch (error) {
      if (now - storeLoggedAt >= STORE_LOG_INTERVAL_MS) {
        storeLoggedAt = now;
        req.log.error(
          "partner replay store failed: token requests are refused with 503",
          { error },
        );
      }
      return fail("replay-store-unavailable");
    }
    return {
      ok: true,
      client,
      keyId,
      method,
      address,
      confirmation,
      tokenType: c.binding === "dpop" ? "DPoP" : "Bearer",
    };
  };

  const authenticateClient = async (
    req: BunRequest,
  ): Promise<ClientAuthentication> => {
    if (recording === undefined) return await authenticate(req, undefined);
    const seen: Seen = { client: undefined, address: undefined };
    const outcome = await authenticate(req, seen);
    if (!outcome.ok)
      recording.refused(
        req,
        {
          endpoint: "token",
          client: seen.client,
          address: seen.address ?? addressOf(req),
        },
        outcome.reason,
        outcome.status,
        outcome.description,
      );
    else
      recording.verified(
        req,
        "token",
        outcome.client,
        outcome.address,
        outcome.keyId,
      );
    return outcome;
  };

  const tokenEndpoint: ReturnType<
    typeof createAuthenticator
  >["tokenEndpoint"] = (issue) => {
    if (typeof issue !== "function")
      throw new ConfigError(
        "partnerVerification(): tokenEndpoint(issue) needs a function that mints the token",
      );
    if (endpoint === undefined)
      throw new ConfigError(
        "partnerVerification(): tokenEndpoint() needs the tokenEndpoint option, the URL partners request tokens from",
      );
    return async (req, res, next) => {
      let outcome: ClientAuthentication;
      try {
        outcome = await authenticateClient(req);
      } catch (error) {
        next(readError(error));
        return;
      }
      if (!outcome.ok) {
        res.status(outcome.status);
        res.setHeader("cache-control", "no-store");
        res.setHeader("pragma", "no-cache");
        if (outcome.basic) res.setHeader("www-authenticate", "Basic");
        if (outcome.status === 503)
          res.setHeader("retry-after", String(RETRY_AFTER_SECONDS));
        res.json({
          error: outcome.error,
          error_description: outcome.description,
        });
        return;
      }
      const { ok: _ok, ...client } = outcome;
      let answer: { readonly [member: string]: JsonValue | undefined };
      try {
        answer = await issue(client, req);
      } catch (error) {
        next(readError(error));
        return;
      }
      res.status(200);
      res.setHeader("cache-control", "no-store");
      res.setHeader("pragma", "no-cache");
      res.json(answer);
    };
  };

  return { authenticateClient, tokenEndpoint };
}
