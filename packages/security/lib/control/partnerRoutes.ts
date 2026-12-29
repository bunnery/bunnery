/**
 * The partner routes (`/partners/*`), served when `createSecurityApi()` is
 * given a `partners` registry: the clients and their credentials, the
 * gateway settings, the signing secrets that do not open, and a tool that
 * shows the signature base the server builds for a request.
 *
 * Who may do what: `partners:read` (analyst and up) reads; `partners:write`
 * (admin and up) changes. A secret is made here and shown once, behind a
 * step-up; a client's credentials are otherwise answered by key id and
 * dates, never a secret, a hash or a sealed value. Every change is audited
 * with its reason. Under two-person approvals a change of the settings
 * waits for a second operator; removing the certificate source is refused
 * while a client relies on a client certificate.
 */
import { readError } from "@bunnery/contract";
import { bodyOf } from "../store/bodies";
import type {
  IssuedPartnerSecretDto,
  PartnerClientDto,
  PartnerCredentialDto,
  PartnerSettingsDto,
  SignatureBaseResultDto,
} from "./contract/partners";
import type { Operator } from "./options";
import type { ControlPlane } from "./plane";
import type { AnyRoute } from "./routes";
import { route } from "./route";
import type { Infer } from "./schema";
import type {
  Ed25519PublicJwk,
  PartnerClient,
  PartnerRegistry,
  PartnerSettings,
} from "../partners/types";
import type { PolicyIssue } from "../policy/errors";
import type { StoredDoc } from "../store/types";
import { createPublicKey, X509Certificate } from "node:crypto";
import { ConfigError } from "@bunnery/common";
import { thumbprintOf } from "@bunnery/common/mtls";
import {
  jwkThumbprint,
  parseSignatureInput,
  signatureBase,
} from "@bunnery/signatures";
import { ANALYTICS_METRICS } from "../analytics/recorder";
import { issueClientSecret } from "../partners/secret";
import { validatePartnerClient } from "../partners/validate";
import { breakGlassOperators } from "./audit/context";
import * as P from "./partnerSchemas";
import { Approval } from "./schemas";
import {
  checkSettings,
  readCertificateSource,
  rotateCredentials,
} from "../partners/registry";
import type { StoredMeta } from "../partners/registry";
import {
  checkCertificateSource,
  savePartnerSettings,
  storedSettings,
} from "./partnerSettings";
import { ApiProblem, conflict, notFound } from "./problems";

/** A day, in milliseconds. */
const DAY = 86_400_000;

/** The overlap a rotation gives the credentials it replaces when none is asked: 7 days. */
const DEFAULT_OVERLAP_DAYS = 7 as const;

/** The most live credentials of one kind a client holds. */
const MAX_CREDENTIALS = 3;

/** How far back "last used" looks, and in which tiers, finest first. */
const LAST_USED_TIERS = [
  { tier: "minute", span: 6 * 3_600_000 },
  { tier: "hour", span: 14 * DAY },
  { tier: "day", span: 90 * DAY },
] as const;

/** Why a change of the settings waits under two-person approvals. */
const SETTINGS_NEED_SECOND_OPERATOR =
  "the partner gateway settings: under two-person approvals a second operator approves them";

/** A credential list entry, as stored. */
interface StoredCredential {
  readonly keyId: string;
  readonly notBefore?: number;
  readonly notAfter?: number;
  readonly registeredAt?: number;
  readonly jwk?: Ed25519PublicJwk;
  readonly thumbprint?: string;
}

/** The public part of a credential: its key id and window, the last use and whether it opens. */
function credentialDto(
  entry: StoredCredential,
  extra: {
    readonly lastUsed: ReadonlyMap<string, number> | undefined;
    readonly unreadable: ReadonlySet<string>;
  },
): PartnerCredentialDto {
  const lastUsedAt = extra.lastUsed?.get(entry.keyId);
  return {
    keyId: entry.keyId,
    ...(entry.notBefore === undefined ? {} : { notBefore: entry.notBefore }),
    ...(entry.notAfter === undefined ? {} : { notAfter: entry.notAfter }),
    ...(typeof entry.registeredAt === "number"
      ? { registeredAt: entry.registeredAt }
      : {}),
    ...(lastUsedAt === undefined ? {} : { lastUsedAt }),
    ...(extra.unreadable.has(entry.keyId) ? { unreadable: true as const } : {}),
  };
}

/** A stored client as the API answers it: never a secret, a hash or a sealed value. */
function clientDto(
  doc: StoredDoc,
  registry: PartnerRegistry,
  use?: ClientUse,
): PartnerClientDto {
  const body = bodyOf("partnerClient", doc);
  const unreadable = new Set(
    registry
      .unreadable()
      .filter((entry) => entry.clientId === doc.id)
      .map((entry) => entry.keyId),
  );
  const extra = { lastUsed: use?.keys, unreadable };
  const auth = body.clientAuth;
  const clientAuth: PartnerClientDto["clientAuth"] =
    auth.method === "private_key_jwt"
      ? {
          method: "private_key_jwt",
          keys: auth.keys.map((entry) => ({
            ...credentialDto(entry, extra),
            jwk: { kty: "OKP", crv: "Ed25519", x: entry.jwk?.x ?? "" },
          })),
        }
      : auth.method === "tls_client_auth"
        ? {
            method: "tls_client_auth",
            thumbprints: auth.thumbprints.map((entry) => ({
              ...credentialDto(entry, extra),
              thumbprint: entry.thumbprint ?? "",
            })),
          }
        : {
            method: "client_secret",
            secrets: auth.secrets.map((entry) => credentialDto(entry, extra)),
          };
  const signing = body.requestSigning;
  const shared =
    signing.alg === "off"
      ? {}
      : {
          ...(signing.tag === undefined ? {} : { tag: signing.tag }),
          ...(signing.components === undefined
            ? {}
            : { components: [...signing.components] }),
        };
  const requestSigning: PartnerClientDto["requestSigning"] =
    signing.alg === "hmac-sha256"
      ? {
          alg: "hmac-sha256",
          secrets: signing.secrets.map((entry) => credentialDto(entry, extra)),
          ...shared,
        }
      : signing.alg === "ed25519"
        ? {
            alg: "ed25519",
            keys: signing.keys.map((entry) => ({
              ...credentialDto(entry, extra),
              jwk: { kty: "OKP", crv: "Ed25519", x: entry.jwk?.x ?? "" },
            })),
            ...shared,
          }
        : { alg: "off" };
  return {
    id: doc.id,
    ...(body.partner === undefined ? {} : { partner: body.partner }),
    active: body.active,
    clientAuth,
    requestSigning,
    tokenBinding: {
      mode: body.tokenBinding.mode,
      ...(body.tokenBinding.since === undefined
        ? {}
        : { since: body.tokenBinding.since }),
    },
    ipAllowlist: [...body.ipAllowlist],
    ...(body.changedBy === undefined ? {} : { changedBy: body.changedBy }),
    ...(body.changeReason === undefined
      ? {}
      : { changeReason: body.changeReason }),
    ...(use?.call === undefined ? {} : { lastUsedAt: use.call }),
    revision: doc.revision,
  };
}

/** One client's last uses, as `partners.requests` counted them. */
interface ClientUse {
  /** When each of its credentials last matched a call or a token request, by key id. */
  readonly keys: Map<string, number>;
  /** When it last made a call that verified (the endpoint `requests`); token requests are not counted. */
  call: number | undefined;
}

/**
 * When each client last made a call that verified, and when each of its
 * credentials was last counted in `partners.requests`, to the start of the
 * minute, hour or day it was counted in, within 90 days; `undefined` when
 * the store keeps no series. One client's with `clientId`, every client's
 * without (a page of the list reads them in three queries, not three a
 * client). A finer tier's answer stands; a coarser one adds what it missed.
 */
async function lastUsedByClient(
  plane: ControlPlane,
  clientId?: string,
): Promise<Map<string, ClientUse> | undefined> {
  const series = plane.store.series;
  if (series === undefined) return undefined;
  const now = plane.now();
  const out = new Map<string, ClientUse>();
  for (const { tier, span } of LAST_USED_TIERS) {
    const found = new Map<string, ClientUse>();
    for (const point of await series({
      metric: ANALYTICS_METRICS.partnersRequests,
      from: now - span,
      to: now + 1,
      tier,
      ...(clientId === undefined ? {} : { dims: { client: clientId } }),
    })) {
      const { client, key, endpoint } = point.dims;
      if (client === undefined || key === undefined || point.value <= 0)
        continue;
      const kept = out.get(client);
      let use = found.get(client);
      if (use === undefined)
        found.set(client, (use = { keys: new Map(), call: undefined }));
      if (kept?.keys.has(key) !== true && (use.keys.get(key) ?? -1) < point.at)
        use.keys.set(key, point.at);
      if (
        endpoint === "requests" &&
        kept?.call === undefined &&
        (use.call ?? -1) < point.at
      )
        use.call = point.at;
    }
    for (const [client, use] of found) {
      let kept = out.get(client);
      if (kept === undefined)
        out.set(client, (kept = { keys: new Map(), call: undefined }));
      for (const [key, at] of use.keys) kept.keys.set(key, at);
      if (kept.call === undefined) kept.call = use.call;
    }
  }
  return out;
}

/** The stored client `id`, or a 404. */
async function storedClient(
  plane: ControlPlane,
  id: string,
): Promise<StoredDoc> {
  const doc = await plane.store.get("partnerClient", id, { open: false });
  if (doc === undefined)
    throw notFound(`partner client "${id}"`, { kind: "partnerClient", id });
  return doc;
}

/**
 * Making a secret shows it to the operator: it needs a fresh second factor
 * where a hook is configured, and is refused under two-person approvals
 * with none (an approval would have to show the secret to someone).
 */
async function secretStepUp(stepUp: () => Promise<boolean>): Promise<void> {
  if (!(await stepUp())) {
    throw new ApiProblem(
      403,
      "forbidden",
      "making a partner secret needs a step-up hook (stepUp); under approvals without one it is refused",
    );
  }
}

/** A stored client secret: its key id, window and hash. */
type ClientSecretCredential = Extract<
  PartnerClient["clientAuth"],
  { readonly method: "client_secret" }
>["secrets"][number];

/** A stored HMAC signing secret: its key id, window and bytes. */
type HmacSecret = Extract<
  PartnerClient["requestSigning"],
  { readonly alg: "hmac-sha256" }
>["secrets"][number];

/** A secret made now: its stored credential and what the operator is shown, once. */
type MadeSecret =
  | {
      readonly use: "client";
      readonly keyId: string;
      readonly shown: string;
      readonly credential: ClientSecretCredential;
    }
  | {
      readonly use: "signing";
      readonly keyId: string;
      readonly shown: string;
      readonly credential: HmacSecret;
    };

/** Makes a client secret (stored as its hash) or an HMAC signing secret (32 random bytes). */
function makeSecret(use: "client"): Extract<MadeSecret, { use: "client" }>;
function makeSecret(use: "signing"): Extract<MadeSecret, { use: "signing" }>;
function makeSecret(use: "client" | "signing"): MadeSecret;
function makeSecret(use: "client" | "signing"): MadeSecret {
  if (use === "client") {
    const issued = issueClientSecret();
    return {
      use,
      keyId: issued.credential.keyId,
      shown: issued.secret,
      credential: issued.credential,
    };
  }
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const keyId = `hs_${crypto.getRandomValues(new Uint8Array(9)).toBase64({ alphabet: "base64url" })}`;
  return {
    use,
    keyId,
    shown: secret.toBase64({ alphabet: "base64url", omitPadding: true }),
    credential: { keyId, secret },
  };
}

/**
 * `list` rotated to `added` (`rotateCredentials()`: those already ended
 * dropped, the others ending after the overlap); a `409` when the key id
 * is taken or the client would hold more than three.
 */
function rotate<
  T extends { readonly keyId: string; readonly notAfter?: number },
>(
  list: readonly T[],
  added: T,
  now: number,
  overlapDays: 1 | 7 | 30 | undefined,
): T[] {
  let rotated: T[];
  try {
    rotated = rotateCredentials(
      list,
      added,
      overlapDays ?? DEFAULT_OVERLAP_DAYS,
      now,
    );
  } catch (error) {
    if (error instanceof ConfigError)
      throw new ApiProblem(
        409,
        "conflict",
        `key id "${added.keyId}" is already the client's: give the new credential another`,
        { params: { keyId: added.keyId } },
      );
    throw error;
  }
  if (rotated.length > MAX_CREDENTIALS)
    throw new ApiProblem(
      409,
      "conflict",
      `the client already holds ${MAX_CREDENTIALS} live credentials of this kind: revoke one first`,
      { params: { limit: MAX_CREDENTIALS } },
    );
  return rotated;
}

/** The client without its revision, as the registry takes it. */
type ClientWrite = Omit<PartnerClient, "revision">;

/** Every credential key id of `client`. */
function keyIdsOf(client: ClientWrite): Set<string> {
  const auth = client.clientAuth;
  const signing = client.requestSigning;
  const lists: readonly (readonly { readonly keyId: string }[])[] = [
    auth.method === "client_secret"
      ? auth.secrets
      : auth.method === "private_key_jwt"
        ? auth.keys
        : auth.thumbprints,
    signing.alg === "hmac-sha256"
      ? signing.secrets
      : signing.alg === "ed25519"
        ? signing.keys
        : [],
  ];
  return new Set(lists.flatMap((list) => list.map((entry) => entry.keyId)));
}

/** Throws a `422` with `issues` when the registry would refuse `client`. */
function checkClient(id: string, client: ClientWrite, now: number): void {
  const issues: PolicyIssue[] = validatePartnerClient(
    { ...client, id, revision: 1 },
    now,
  );
  if (issues.length > 0)
    throw new ApiProblem(
      422,
      "invalid_request",
      `the partner client "${id}" is refused: ${issues[0].message}${issues.length > 1 ? ` (and ${issues.length - 1} more)` : ""}`,
      {
        issues: issues.map((issue) => ({
          message: issue.message,
          path: [...issue.path],
        })),
        params: { id, issue: issues[0].message, more: issues.length - 1 },
      },
    );
}

/**
 * Refuses a write that would keep a signing secret that does not open:
 * the registry would have to write it again, and only its sealed form is
 * there. Revoking one is the way out.
 */
function refuseUnreadable(registry: PartnerRegistry, id: string): void {
  const stuck = registry.unreadable().filter((entry) => entry.clientId === id);
  if (stuck.length > 0)
    throw new ApiProblem(
      409,
      "conflict",
      `the client has signing secrets that do not open (${stuck.map((entry) => entry.keyId).join(", ")}): revoke them first, or bring back the sealing key`,
      { params: { keyIds: stuck.map((entry) => entry.keyId).join(", ") } },
    );
}

/** The client `id` as the registry answers it (secrets opened), at `revision`, or a 404 / 409. */
async function openedClient(
  plane: ControlPlane,
  registry: PartnerRegistry,
  id: string,
  revision?: number,
): Promise<PartnerClient & { readonly revision: number }> {
  const doc = await storedClient(plane, id);
  if (revision !== undefined && doc.revision !== revision)
    throw conflict(
      `partner client "${id}" changed since revision ${revision}`,
      clientDto(doc, registry),
      { kind: "partnerClient", id, revision },
    );
  const client = await registry.clients(id);
  if (client === undefined)
    throw notFound(`partner client "${id}"`, { kind: "partnerClient", id });
  return { ...client, revision: doc.revision };
}

/** Writes `client` through the registry at `revision`, audited as `action`. */
async function writeClient(
  plane: ControlPlane,
  registry: PartnerRegistry,
  operator: Operator,
  id: string,
  client: ClientWrite,
  revision: number | null,
  reason: string,
  action: string,
  extra: Record<string, string | number | boolean> = {},
): Promise<StoredDoc> {
  checkClient(id, client, plane.now());
  const written = await plane.audited(
    {
      action,
      scope: "global",
      target: { kind: "partnerClient", id, revision: (revision ?? 0) + 1 },
      extra: { reason, ...extra },
    },
    async () => {
      try {
        return await registry.put(
          { ...client, id },
          { ifRevision: revision, by: operator.id, reason },
        );
      } catch (error) {
        if (error instanceof ConfigError)
          throw new ApiProblem(422, "invalid_request", error.message);
        throw error;
      }
    },
  );
  if (!written.ok) {
    const now = await plane.store.get("partnerClient", id, { open: false });
    throw conflict(
      revision === null
        ? `partner client "${id}" already exists`
        : `partner client "${id}" changed since revision ${revision}`,
      now === undefined ? null : clientDto(now, registry),
      revision === null
        ? { kind: "partnerClient", id }
        : { kind: "partnerClient", id, revision },
    );
  }
  return await storedClient(plane, id);
}

/** A public key from a JWK or a PEM: Ed25519 only. */
function publicJwk(input: {
  readonly jwk?: Ed25519PublicJwk;
  readonly pem?: string;
}): Ed25519PublicJwk {
  if ((input.jwk === undefined) === (input.pem === undefined))
    throw new ApiProblem(
      400,
      "invalid_request",
      "give the public key as jwk or as pem, one of them",
    );
  if (input.jwk !== undefined) return input.jwk;
  let exported: { readonly x?: string };
  try {
    const key = createPublicKey(input.pem!);
    if (key.asymmetricKeyType !== "ed25519")
      throw new Error("not an Ed25519 key");
    exported = key.export({ format: "jwk" });
  } catch {
    throw new ApiProblem(
      400,
      "invalid_request",
      "the pem is not an Ed25519 public key (-----BEGIN PUBLIC KEY-----)",
    );
  }
  return { kty: "OKP", crv: "Ed25519", x: exported.x! };
}

/** A certificate's facts, or a `400`. */
function certificateOf(pem: string): {
  readonly thumbprint: string;
  readonly subject: string;
  readonly issuer: string;
  readonly notBefore: number;
  readonly notAfter: number;
} {
  let certificate: X509Certificate;
  try {
    certificate = new X509Certificate(pem);
  } catch {
    throw new ApiProblem(
      400,
      "invalid_request",
      "the pem is not a certificate (-----BEGIN CERTIFICATE-----)",
    );
  }
  return {
    thumbprint: thumbprintOf(certificate),
    subject: certificate.subject,
    issuer: certificate.issuer,
    notBefore: certificate.validFromDate.getTime(),
    notAfter: certificate.validToDate.getTime(),
  };
}

/** The settings as the API answers them. */
function settingsDto(
  settings: PartnerSettings | undefined,
  doc: StoredDoc | undefined,
): PartnerSettingsDto {
  const body: Partial<StoredMeta> =
    doc === undefined ? {} : bodyOf("partnerSettings", doc);
  return {
    publicOrigin: settings?.publicOrigin ?? "",
    ...(settings?.tokenEndpoint === undefined
      ? {}
      : { tokenEndpoint: settings.tokenEndpoint }),
    ...(settings?.proxies === undefined
      ? {}
      : { proxies: [...settings.proxies] }),
    ...(settings?.floor === undefined ? {} : { floor: settings.floor }),
    ...(settings?.certificate === undefined
      ? {}
      : { certificate: settings.certificate }),
    ...(body.changedBy === undefined ? {} : { changedBy: body.changedBy }),
    ...(body.changeReason === undefined
      ? {}
      : { changeReason: body.changeReason }),
    revision: doc?.revision ?? null,
  };
}

/** The settings a `PUT` takes, without its absent members. */
function settingsFrom(
  input: Infer<typeof P.PartnerSettingsBody>["settings"],
): PartnerSettings {
  return {
    publicOrigin: input.publicOrigin,
    ...(input.tokenEndpoint === undefined
      ? {}
      : { tokenEndpoint: input.tokenEndpoint }),
    ...(input.proxies === undefined ? {} : { proxies: [...input.proxies] }),
    ...(input.floor === undefined ? {} : { floor: input.floor }),
    ...(input.certificate === undefined
      ? {}
      : { certificate: readCertificateSource(input.certificate) }),
  };
}

/** The `Headers` the signature-base tool builds its base from. */
function headersOf(record: Readonly<Record<string, string>>): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(record)) {
    try {
      headers.append(name, value);
    } catch {
      throw new ApiProblem(
        400,
        "invalid_request",
        `the header ${JSON.stringify(name)} is not a valid header`,
        { params: { header: name } },
      );
    }
  }
  return headers;
}

/** The base the server builds for a request, or why it cannot. */
function signatureBaseOf(
  input: Infer<typeof P.SignatureBaseBody>,
): SignatureBaseResultDto {
  const headers = headersOf(input.headers);
  const field = headers.get("signature-input");
  if (field === null)
    return { ok: false, error: "the request has no Signature-Input header" };
  const inputs = parseSignatureInput(field);
  if (inputs === undefined)
    return {
      ok: false,
      error: "the Signature-Input header is not a valid RFC 9421 field",
    };
  const label = input.label ?? [...inputs.keys()][0];
  const chosen = inputs.get(label);
  if (chosen === undefined)
    return {
      ok: false,
      error: `Signature-Input has no signature labelled ${JSON.stringify(label)} (it has ${[...inputs.keys()].join(", ")})`,
    };
  try {
    const base = signatureBase(
      { method: input.method.toUpperCase(), url: input.url, headers },
      chosen,
    );
    return { ok: true, base, label, components: [...chosen.components] };
  } catch (error) {
    return { ok: false, error: readError(error).message };
  }
}

/** The partner routes over `registry`, on `plane`. */
export function partnerRoutes(
  registry: PartnerRegistry,
  approvals: "off" | "two-person",
): AnyRoute[] {
  return [
    // ── Clients ────────────────────────────────────────────────────────────
    route({
      method: "get",
      path: "/partners/clients",
      summary:
        "The partner clients, a page at a time: credentials by key id and dates, never a secret",
      tag: "partners",
      query: P.PartnerListQuery,
      responses: { 200: P.PartnerClients },
      handle: async ({ plane, require, query }) => {
        await require("partners:read", "global");
        const q = query;
        const page = await plane.store.list(
          "partnerClient",
          {
            limit: q.limit ?? 50,
            ...(q.cursor === undefined ? {} : { cursor: q.cursor }),
          },
          { open: false },
        );
        // Each client's last use, as its own page shows it.
        const lastUsed =
          page.items.length === 0 ? undefined : await lastUsedByClient(plane);
        return {
          status: 200,
          body: {
            items: page.items.map((doc) =>
              clientDto(doc, registry, lastUsed?.get(doc.id)),
            ),
            ...(page.next === undefined ? {} : { next: page.next }),
          },
        };
      },
    }),
    route({
      method: "get",
      path: "/partners/clients/:id",
      summary: "One partner client, with when each credential was last used",
      tag: "partners",
      params: P.PartnerClientParams,
      responses: { 200: P.PartnerClient },
      problems: [404],
      handle: async ({ plane, require, params }) => {
        await require("partners:read", "global");
        const { id } = params;
        const doc = await storedClient(plane, id);
        // Reading it through the registry notes the secrets that do not open.
        await registry.clients(id);
        return {
          status: 200,
          body: clientDto(
            doc,
            registry,
            (await lastUsedByClient(plane, id))?.get(id),
          ),
        };
      },
    }),
    route({
      method: "put",
      path: "/partners/clients/:id",
      summary:
        "Makes a partner client (revision null) or changes it at the revision read; a secret it needs is made and shown once",
      tag: "partners",
      params: P.PartnerClientParams,
      body: P.PartnerClientBody,
      responses: { 200: P.PartnerClientWrite, 201: P.PartnerClientWrite },
      problems: [403, 404, 409, 422],
      handle: async ({ plane, require, params, body, operator, stepUp }) => {
        await require("partners:write", "global");
        const { id } = params;
        const input = body;
        const before =
          input.revision === null
            ? undefined
            : await openedClient(plane, registry, id, input.revision);
        if (before !== undefined) refuseUnreadable(registry, id);
        const issued: MadeSecret[] = [];
        const now = plane.now();
        const keyed = async <
          T extends { readonly keyId?: string; readonly jwk: Ed25519PublicJwk },
        >(
          list: readonly T[],
        ) =>
          await Promise.all(
            list.map(async (entry) => ({
              ...entry,
              keyId: entry.keyId ?? (await jwkThumbprint(entry.jwk)),
            })),
          );
        const auth = input.client.clientAuth;
        let clientAuth: PartnerClient["clientAuth"];
        if (auth.method === "client_secret") {
          if (before?.clientAuth.method === "client_secret") {
            clientAuth = before.clientAuth;
          } else {
            const made = makeSecret("client");
            issued.push(made);
            clientAuth = {
              method: "client_secret",
              secrets: [made.credential],
            };
          }
        } else if (auth.method === "private_key_jwt") {
          clientAuth = {
            method: "private_key_jwt",
            keys: await keyed(auth.keys),
          };
        } else {
          clientAuth = {
            method: "tls_client_auth",
            thumbprints: auth.thumbprints.map((entry) => ({
              ...entry,
              keyId: entry.keyId ?? entry.thumbprint,
            })),
          };
        }
        const signing = input.client.requestSigning;
        let requestSigning: PartnerClient["requestSigning"];
        if (signing.alg === "hmac-sha256") {
          const kept =
            before?.requestSigning.alg === "hmac-sha256"
              ? before.requestSigning.secrets
              : undefined;
          let secrets = kept;
          if (secrets === undefined) {
            const made = makeSecret("signing");
            issued.push(made);
            secrets = [made.credential];
          }
          requestSigning = {
            alg: "hmac-sha256",
            secrets,
            ...(signing.tag === undefined ? {} : { tag: signing.tag }),
            ...(signing.components === undefined
              ? {}
              : { components: [...signing.components] }),
          };
        } else if (signing.alg === "ed25519") {
          requestSigning = {
            alg: "ed25519",
            keys: await keyed(signing.keys),
            ...(signing.tag === undefined ? {} : { tag: signing.tag }),
            ...(signing.components === undefined
              ? {}
              : { components: [...signing.components] }),
          };
        } else {
          requestSigning = { alg: "off" };
        }
        const client: ClientWrite = {
          id,
          ...(input.client.partner === undefined
            ? {}
            : { partner: input.client.partner }),
          active: input.client.active,
          clientAuth,
          requestSigning,
          tokenBinding: input.client.tokenBinding,
          ipAllowlist: [...input.client.ipAllowlist],
        };
        checkClient(id, client, now);
        if (issued.length > 0) await secretStepUp(stepUp);
        const doc = await writeClient(
          plane,
          registry,
          operator,
          id,
          client,
          input.revision,
          input.reason,
          "partner.client.put",
          issued.length === 0
            ? {}
            : { issued: issued.map((made) => made.keyId).join(",") },
        );
        return {
          status: input.revision === null ? 201 : 200,
          body: {
            client: clientDto(doc, registry),
            issued: issued.map((made) => ({
              keyId: made.keyId,
              secret: made.shown,
              use: made.use,
            })),
          },
        };
      },
    }),
    route({
      method: "delete",
      path: "/partners/clients/:id",
      summary:
        "Deletes a partner client at the revision read: its calls are refused at once",
      tag: "partners",
      params: P.PartnerClientParams,
      query: P.PartnerDeleteQuery,
      responses: { 204: null },
      problems: [404, 409],
      handle: async ({ plane, require, params, query }) => {
        await require("partners:write", "global");
        const { id } = params;
        const { revision, reason } = query;
        const doc = await storedClient(plane, id);
        const removed = await plane.audited(
          {
            action: "partner.client.remove",
            scope: "global",
            target: { kind: "partnerClient", id, deleted: true },
            before: clientDto(doc, registry),
            extra: { reason },
          },
          async () => await registry.remove(id, revision),
        );
        if (!removed) {
          const now = await plane.store.get("partnerClient", id, {
            open: false,
          });
          throw conflict(
            `partner client "${id}" changed since revision ${revision}`,
            now === undefined ? null : clientDto(now, registry),
            { kind: "partnerClient", id, revision },
          );
        }
        return { status: 204 };
      },
    }),

    // ── Credentials ────────────────────────────────────────────────────────
    route({
      method: "post",
      path: "/partners/clients/:id/secrets",
      summary:
        "Issues a client secret or an HMAC signing secret, shown this once; the live ones it replaces end after the overlap",
      tag: "partners",
      params: P.PartnerClientParams,
      body: P.PartnerSecretBody,
      responses: { 201: P.IssuedPartnerSecret },
      problems: [403, 404, 409, 422],
      handle: async ({ plane, require, params, body, operator, stepUp }) => {
        await require("partners:write", "global");
        const { id } = params;
        const input = body;
        const before = await openedClient(plane, registry, id);
        refuseUnreadable(registry, id);
        const now = plane.now();
        const made = makeSecret(input.use);
        const { revision, ...rest } = before;
        let client: ClientWrite;
        if (made.use === "client") {
          if (rest.clientAuth.method !== "client_secret")
            throw new ApiProblem(
              409,
              "conflict",
              `the client authenticates with ${rest.clientAuth.method}, not a client secret`,
              { params: { method: rest.clientAuth.method } },
            );
          client = {
            ...rest,
            clientAuth: {
              method: "client_secret",
              secrets: rotate(
                rest.clientAuth.secrets,
                made.credential,
                now,
                input.overlapDays,
              ),
            },
          };
        } else {
          const signing = rest.requestSigning;
          if (signing.alg !== "hmac-sha256")
            throw new ApiProblem(
              409,
              "conflict",
              `the client's calls are signed with ${signing.alg}, not an HMAC secret`,
              { params: { alg: signing.alg } },
            );
          client = {
            ...rest,
            requestSigning: {
              ...signing,
              secrets: rotate(
                signing.secrets,
                made.credential,
                now,
                input.overlapDays,
              ),
            },
          };
        }
        await secretStepUp(stepUp);
        const doc = await writeClient(
          plane,
          registry,
          operator,
          id,
          client,
          revision,
          input.reason,
          "partner.secret.issue",
          { use: input.use, keyId: made.keyId },
        );
        const answer: IssuedPartnerSecretDto = {
          keyId: made.keyId,
          secret: made.shown,
          use: input.use,
          client: clientDto(doc, registry),
        };
        return { status: 201, body: answer };
      },
    }),
    route({
      method: "post",
      path: "/partners/clients/:id/secrets/:keyId/revoke",
      summary:
        "Revokes a credential of the client at once: a secret, a key or a certificate (one that does not open included)",
      tag: "partners",
      params: P.PartnerCredentialParams,
      body: P.PartnerReasonBody,
      responses: { 200: P.PartnerClient },
      problems: [404, 409, 422],
      handle: async ({ plane, require, params, body, operator }) => {
        await require("partners:write", "global");
        const { id, keyId } = params;
        const { reason } = body;
        const before = await openedClient(plane, registry, id);
        const stuck = new Set(
          registry
            .unreadable()
            .filter((entry) => entry.clientId === id)
            .map((entry) => entry.keyId),
        );
        // A secret that does not open can be written again only as what it
        // was answered as: revoking one gives up on every one of them.
        if (stuck.size > 0 && !stuck.has(keyId)) refuseUnreadable(registry, id);
        const drop = stuck.has(keyId)
          ? new Set([...stuck, keyId])
          : new Set([keyId]);
        const { revision, ...rest } = before;
        const without = <T extends { readonly keyId: string }>(
          list: readonly T[],
        ) => list.filter((entry) => !drop.has(entry.keyId));
        const auth = rest.clientAuth;
        const signing = rest.requestSigning;
        const clientAuth: PartnerClient["clientAuth"] =
          auth.method === "client_secret"
            ? { ...auth, secrets: without(auth.secrets) }
            : auth.method === "private_key_jwt"
              ? { ...auth, keys: without(auth.keys) }
              : { ...auth, thumbprints: without(auth.thumbprints) };
        const requestSigning: PartnerClient["requestSigning"] =
          signing.alg === "hmac-sha256"
            ? { ...signing, secrets: without(signing.secrets) }
            : signing.alg === "ed25519"
              ? { ...signing, keys: without(signing.keys) }
              : signing;
        const client: ClientWrite = { ...rest, clientAuth, requestSigning };
        if (!keyIdsOf(rest).has(keyId))
          throw notFound(`credential "${keyId}" of partner client "${id}"`, {
            kind: "credential",
            id: keyId,
            client: id,
          });
        const doc = await writeClient(
          plane,
          registry,
          operator,
          id,
          client,
          revision,
          reason,
          "partner.secret.revoke",
          {
            keyId,
            ...(drop.size > 1
              ? { alsoRevoked: [...drop].filter((k) => k !== keyId).join(",") }
              : {}),
          },
        );
        return { status: 200, body: clientDto(doc, registry) };
      },
    }),
    route({
      method: "post",
      path: "/partners/clients/:id/keys",
      summary:
        "Registers a partner's Ed25519 public key (a JWK or a PEM) for client assertions or request signing; the live ones it replaces end after the overlap",
      tag: "partners",
      params: P.PartnerClientParams,
      body: P.PartnerKeyBody,
      responses: { 201: P.PartnerClient },
      problems: [404, 409, 422],
      handle: async ({ plane, require, params, body, operator }) => {
        await require("partners:write", "global");
        const { id } = params;
        const input = body;
        const jwk = publicJwk(input);
        const keyId = input.keyId ?? (await jwkThumbprint(jwk));
        const before = await openedClient(plane, registry, id);
        refuseUnreadable(registry, id);
        const now = plane.now();
        const { revision, ...rest } = before;
        let client: ClientWrite;
        if (input.use === "assertion") {
          if (rest.clientAuth.method !== "private_key_jwt")
            throw new ApiProblem(
              409,
              "conflict",
              `the client authenticates with ${rest.clientAuth.method}, not client assertions (private_key_jwt)`,
              { params: { method: rest.clientAuth.method } },
            );
          client = {
            ...rest,
            clientAuth: {
              method: "private_key_jwt",
              keys: rotate(
                rest.clientAuth.keys,
                { keyId, jwk },
                now,
                input.overlapDays,
              ),
            },
          };
        } else {
          const signing = rest.requestSigning;
          if (signing.alg !== "ed25519")
            throw new ApiProblem(
              409,
              "conflict",
              `the client's calls are signed with ${signing.alg}, not an Ed25519 key`,
              { params: { alg: signing.alg } },
            );
          client = {
            ...rest,
            requestSigning: {
              ...signing,
              keys: rotate(
                signing.keys,
                { keyId, jwk },
                now,
                input.overlapDays,
              ),
            },
          };
        }
        const doc = await writeClient(
          plane,
          registry,
          operator,
          id,
          client,
          revision,
          input.reason,
          "partner.key.register",
          { use: input.use, keyId },
        );
        return { status: 201, body: clientDto(doc, registry) };
      },
    }),
    route({
      method: "post",
      path: "/partners/clients/:id/certificates",
      summary:
        "Registers a client certificate (a PEM) for tls_client_auth by its thumbprint; the live ones it replaces end after the overlap",
      tag: "partners",
      params: P.PartnerClientParams,
      body: P.PartnerCertificateBody,
      responses: { 201: P.PartnerClient },
      problems: [404, 409, 422],
      handle: async ({ plane, require, params, body, operator }) => {
        await require("partners:write", "global");
        const { id } = params;
        const input = body;
        const { thumbprint } = certificateOf(input.pem);
        const before = await openedClient(plane, registry, id);
        refuseUnreadable(registry, id);
        const { revision, ...rest } = before;
        if (rest.clientAuth.method !== "tls_client_auth")
          throw new ApiProblem(
            409,
            "conflict",
            `the client authenticates with ${rest.clientAuth.method}, not a client certificate (tls_client_auth)`,
            { params: { method: rest.clientAuth.method } },
          );
        const keyId = input.keyId ?? thumbprint;
        const client: ClientWrite = {
          ...rest,
          clientAuth: {
            method: "tls_client_auth",
            thumbprints: rotate(
              rest.clientAuth.thumbprints,
              { keyId, thumbprint },
              plane.now(),
              input.overlapDays,
            ),
          },
        };
        const doc = await writeClient(
          plane,
          registry,
          operator,
          id,
          client,
          revision,
          input.reason,
          "partner.certificate.register",
          { keyId, thumbprint },
        );
        return { status: 201, body: clientDto(doc, registry) };
      },
    }),
    route({
      method: "post",
      path: "/partners/certificates/thumbprint",
      summary:
        "A certificate's thumbprint, subject, issuer and validity, to check before registering it; nothing is stored",
      tag: "partners",
      reads: true,
      body: P.PartnerPemBody,
      responses: { 200: P.PartnerCertificateInfo },
      handle: async ({ require, body }) => {
        await require("partners:read", "global");
        const { pem } = body;
        return { status: 200, body: certificateOf(pem) };
      },
    }),

    // ── Settings ───────────────────────────────────────────────────────────
    route({
      method: "get",
      path: "/partners/settings",
      summary:
        "The gateway's partner settings: the public origin, the token endpoint, the proxies, the floor and the certificate source",
      tag: "partners",
      responses: { 200: P.PartnerSettings },
      handle: async ({ plane, require }) => {
        await require("partners:read", "global");
        const { settings, doc } = await storedSettings(plane.store);
        return { status: 200, body: settingsDto(settings, doc) };
      },
    }),
    route({
      method: "put",
      path: "/partners/settings",
      summary:
        "Changes the gateway's partner settings at the revision read (under two-person approvals, an approval)",
      tag: "partners",
      body: P.PartnerSettingsBody,
      responses: { 200: P.PartnerSettings, 202: Approval },
      problems: [409, 422],
      handle: async ({ plane, require, body, operator, stepUp }) => {
        await require("partners:write", "global");
        const input = body;
        let settings: PartnerSettings;
        try {
          settings = settingsFrom(input.settings);
          checkSettings(settings);
        } catch (error) {
          if (error instanceof ConfigError)
            throw new ApiProblem(422, "invalid_request", error.message);
          throw error;
        }
        const { settings: before } = await storedSettings(plane.store);
        await checkCertificateSource(plane.store, before, settings);
        if (approvals === "two-person" && !breakGlassOperators.has(operator)) {
          await stepUp();
          return {
            status: 202,
            body: await plane.requestApproval(
              "partnerSettings.update",
              "global",
              operator,
              {
                kind: "partnerSettings.update",
                settings,
                revision: input.revision,
                reason: input.reason,
              },
              { ...settings, reason: input.reason },
              [SETTINGS_NEED_SECOND_OPERATOR],
            ),
          };
        }
        await plane.audited(
          {
            action: "partner.settings.update",
            scope: "global",
            target: {
              kind: "partnerSettings",
              id: "default",
              revision: (input.revision ?? 0) + 1,
            },
            after: settings,
            extra: { reason: input.reason },
          },
          async () =>
            await savePartnerSettings(
              plane.store,
              registry,
              settings,
              input.revision,
              operator.id,
              input.reason,
            ),
        );
        const now = await storedSettings(plane.store);
        return { status: 200, body: settingsDto(now.settings, now.doc) };
      },
    }),

    // ── Tools ──────────────────────────────────────────────────────────────
    route({
      method: "post",
      path: "/partners/signature-base",
      summary:
        "The signature base the server builds for a signed request (RFC 9421), to compare with the partner's; nothing is verified or stored",
      tag: "partners",
      reads: true,
      body: P.SignatureBaseBody,
      responses: { 200: P.SignatureBaseResult },
      handle: async ({ require, body }) => {
        await require("partners:read", "global");
        return {
          status: 200,
          body: signatureBaseOf(body),
        };
      },
    }),
    route({
      method: "get",
      path: "/partners/unreadable",
      summary:
        "The partner signing secrets whose sealed value did not open: they are never live until revoked or the sealing key is back",
      tag: "partners",
      responses: { 200: P.PartnerUnreadable },
      handle: async ({ require }) => {
        await require("partners:read", "global");
        return {
          status: 200,
          body: {
            items: registry.unreadable().map((entry) => ({
              clientId: entry.clientId,
              keyId: entry.keyId,
              reason: entry.reason,
              ...(entry.sealingKeyId === undefined
                ? {}
                : { sealingKeyId: entry.sealingKeyId }),
              since: entry.since,
            })),
          },
        };
      },
    }),
  ];
}
