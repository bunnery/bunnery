/**
 * Azure Resource Manager access tokens without an SDK: a client secret, a
 * federated token (AKS workload identity), or a managed identity (Container
 * Apps' and App Service's identity endpoint, then IMDS).
 */
import type { CredentialWorld } from "./aws-credentials";
import type { AccessToken } from "./token-cache";
import process from "node:process";
import { ProviderError } from "../errors";
import { readField, readText } from "./read";
import { TokenCache } from "./token-cache";

/** The resource every token is for: Azure Resource Manager. */
export const AZURE_RESOURCE = "https://management.azure.com/";

/** The same, as an OAuth 2.0 scope. */
const AZURE_SCOPE = "https://management.azure.com/.default";

/** Microsoft Entra ID's host, unless `AZURE_AUTHORITY_HOST` names another. */
const AUTHORITY_HOST = "https://login.microsoftonline.com";

/** IMDS's token address. */
const IMDS_TOKEN_URL = "http://169.254.169.254/metadata/identity/oauth2/token";

/** How long IMDS may take before the chain gives up: off Azure, it never answers. */
const IMDS_TIMEOUT_MS = 1000;

/** A token's lifetime when an answer gives none. */
const DEFAULT_LIFETIME_S = 3600;

/** A service principal's client secret. */
export interface AzureClientSecret {
  /** The directory (tenant) id. */
  readonly tenantId: string;
  /** The application (client) id. */
  readonly clientId: string;
  /** The client secret. */
  readonly clientSecret: string;
}

/** A federated identity: a token file another system writes, such as AKS workload identity's. */
export interface AzureFederatedToken {
  /** The directory (tenant) id. */
  readonly tenantId: string;
  /** The application (client) id. */
  readonly clientId: string;
  /** The file holding the federated token, read again for every new token since it rotates. */
  readonly federatedTokenFile: string;
}

/** Where an Azure token comes from: a client secret, a federated token file, `{ managedIdentity }`, or a function returning a token (called each time, so it caches its own). Absent, the default chain. */
export type AzureTokenSource =
  | AzureClientSecret
  | AzureFederatedToken
  | {
      /** A managed identity: `true` for the system-assigned one, or a user-assigned one's client id. */
      readonly managedIdentity: true | { readonly clientId: string };
    }
  | (() => string | Promise<string>);

/** What Entra ID, the identity endpoint and IMDS answer. */
interface TokenAnswer {
  access_token?: string;
  expires_in?: number | string;
  expires_on?: number | string;
  error?: string;
}

/** An `auth` error naming what was tried, never a secret. */
function authError(
  message: string,
  platformCode?: string,
  status?: number,
): ProviderError {
  return new ProviderError(message, "auth", {
    ...(platformCode === undefined ? {} : { platformCode }),
    ...(status === undefined ? {} : { status }),
  });
}

/** A value as a number or its text, as Azure writes a token's lifetime either way. */
function readNumberOrText(value: unknown): number | string | undefined {
  return typeof value === "number" || typeof value === "string"
    ? value
    : undefined;
}

/** A token endpoint's answer, read field by field: a field of another type reads as missing. */
function readTokenAnswer(value: unknown): TokenAnswer {
  const token = readField(value, "access_token", readText);
  const expiresIn = readField(value, "expires_in", readNumberOrText);
  const expiresOn = readField(value, "expires_on", readNumberOrText);
  const error = readField(value, "error", readText);
  return {
    ...(token === undefined ? {} : { access_token: token }),
    ...(expiresIn === undefined ? {} : { expires_in: expiresIn }),
    ...(expiresOn === undefined ? {} : { expires_on: expiresOn }),
    ...(error === undefined ? {} : { error }),
  };
}

/** When a token expires, from `expires_on` (epoch seconds) or `expires_in` (seconds from now). */
function expiryOf(body: TokenAnswer, now: number): number {
  const on = Number(body.expires_on);
  if (Number.isFinite(on) && on > 0) return on * 1000;
  const inSeconds = Number(body.expires_in);
  return (
    now +
    (Number.isFinite(inSeconds) && inSeconds > 0
      ? inSeconds
      : DEFAULT_LIFETIME_S) *
      1000
  );
}

/** A token from an answer, or the error it names. */
async function readToken(
  response: Response,
  where: string,
  now: number,
): Promise<AccessToken> {
  let body: TokenAnswer = {};
  try {
    body = readTokenAnswer(await response.json());
  } catch {
    // Read below as an answer without a token.
  }
  if (!response.ok) {
    const message = `${where} answered ${response.status}${body.error ? ` (${body.error})` : ""}`;
    if (response.status === 429) {
      throw new ProviderError(message, "throttled", {
        status: 429,
        ...(body.error ? { platformCode: body.error } : {}),
      });
    }
    if (response.status >= 500) {
      throw new ProviderError(message, "transient", {
        status: response.status,
      });
    }
    throw authError(message, body.error, response.status);
  }
  if (typeof body.access_token !== "string" || body.access_token === "") {
    throw authError(`${where} answered without an access token`);
  }
  return { token: body.access_token, expiresAt: expiryOf(body, now) };
}

/** Sends `request`, a network failure being `failure`. */
async function send(
  world: CredentialWorld,
  request: Request,
  failure: () => ProviderError,
): Promise<Response> {
  try {
    return await world.fetch(request);
  } catch {
    throw failure();
  }
}

/** A client-credentials grant at Entra ID's token endpoint. */
async function fromEntra(
  world: CredentialWorld,
  tenantId: string,
  form: Record<string, string>,
): Promise<AccessToken> {
  const host = (world.env.AZURE_AUTHORITY_HOST ?? AUTHORITY_HOST).replace(
    /\/+$/,
    "",
  );
  const response = await send(
    world,
    new Request(`${host}/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        scope: AZURE_SCOPE,
        ...form,
      }).toString(),
    }),
    () => new ProviderError("Entra ID did not answer", "transient"),
  );
  return readToken(response, "Entra ID", world.now());
}

/** A token for a federated identity: the file's token as the client assertion. */
async function fromFederated(
  world: CredentialWorld,
  source: AzureFederatedToken,
): Promise<AccessToken> {
  let assertion: string;
  try {
    assertion = (await world.readFile(source.federatedTokenFile)).trim();
  } catch {
    throw authError(
      `the federated token file ${source.federatedTokenFile} could not be read`,
    );
  }
  return fromEntra(world, source.tenantId, {
    client_id: source.clientId,
    client_assertion_type:
      "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
    client_assertion: assertion,
  });
}

/** A managed identity's token: the identity endpoint when the platform sets one, else IMDS; `undefined` when neither answers and `required` is false. */
async function fromManagedIdentity(
  world: CredentialWorld,
  clientId: string | undefined,
  required: boolean,
): Promise<AccessToken | undefined> {
  const endpoint = world.env.IDENTITY_ENDPOINT;
  const header = world.env.IDENTITY_HEADER;
  if (endpoint && header) {
    const url = new URL(endpoint);
    url.searchParams.set("resource", AZURE_RESOURCE);
    url.searchParams.set("api-version", "2019-08-01");
    if (clientId !== undefined) url.searchParams.set("client_id", clientId);
    const response = await send(
      world,
      new Request(url.href, { headers: { "x-identity-header": header } }),
      () =>
        new ProviderError(
          "the managed identity endpoint did not answer",
          "transient",
        ),
    );
    return readToken(response, "the managed identity endpoint", world.now());
  }
  const url = new URL(IMDS_TOKEN_URL);
  url.searchParams.set("api-version", "2018-02-01");
  url.searchParams.set("resource", AZURE_RESOURCE);
  if (clientId !== undefined) url.searchParams.set("client_id", clientId);
  let response: Response;
  try {
    response = await world.fetch(
      new Request(url.href, {
        headers: { metadata: "true" },
        signal: AbortSignal.timeout(IMDS_TIMEOUT_MS),
      }),
    );
  } catch {
    if (!required) return undefined;
    throw authError("Azure's instance metadata service did not answer");
  }
  return readToken(response, "Azure's instance metadata service", world.now());
}

/** The default chain: a client secret, a federated token, then a managed identity, all from the environment. */
async function defaultChain(world: CredentialWorld): Promise<AccessToken> {
  const { env } = world;
  const tenantId = env.AZURE_TENANT_ID;
  const clientId = env.AZURE_CLIENT_ID;
  if (tenantId && clientId && env.AZURE_CLIENT_SECRET) {
    return fromEntra(world, tenantId, {
      client_id: clientId,
      client_secret: env.AZURE_CLIENT_SECRET,
    });
  }
  if (tenantId && clientId && env.AZURE_FEDERATED_TOKEN_FILE) {
    return fromFederated(world, {
      tenantId,
      clientId,
      federatedTokenFile: env.AZURE_FEDERATED_TOKEN_FILE,
    });
  }
  const found = await fromManagedIdentity(world, clientId || undefined, false);
  if (found === undefined) {
    throw authError(
      "no Azure credentials found: set AZURE_TENANT_ID, AZURE_CLIENT_ID and AZURE_CLIENT_SECRET (or AZURE_FEDERATED_TOKEN_FILE), run with a managed identity, or pass credentials",
    );
  }
  return found;
}

/** Resolves Azure tokens against a world: the chain and its caches. One per world. */
export function azureTokenResolver(
  world: CredentialWorld,
): (source?: AzureTokenSource) => Promise<string> {
  const chain = new TokenCache(() => defaultChain(world));
  const caches = new WeakMap<object, TokenCache>();
  /** The cache for one source object, made on first use. */
  const cacheFor = (
    source: object,
    load: () => Promise<AccessToken>,
  ): TokenCache => {
    let cached = caches.get(source);
    if (cached === undefined) {
      cached = new TokenCache(load);
      caches.set(source, cached);
    }
    return cached;
  };
  return async (source?: AzureTokenSource): Promise<string> => {
    if (source === undefined) return chain.get(world.now());
    if (typeof source === "function") return source();
    if ("managedIdentity" in source) {
      const identity = source.managedIdentity;
      const clientId = identity === true ? undefined : identity.clientId;
      return cacheFor(source, async () => {
        const found = await fromManagedIdentity(world, clientId, true);
        // `required` makes it throw rather than answer nothing.
        if (found === undefined)
          throw authError("Azure's instance metadata service did not answer");
        return found;
      }).get(world.now());
    }
    if (!source.tenantId || !source.clientId) {
      throw authError(
        "the Azure credentials given have no tenantId or no clientId",
      );
    }
    if ("clientSecret" in source) {
      return cacheFor(source, () =>
        fromEntra(world, source.tenantId, {
          client_id: source.clientId,
          client_secret: source.clientSecret,
        }),
      ).get(world.now());
    }
    return cacheFor(source, () => fromFederated(world, source)).get(
      world.now(),
    );
  };
}

/** The process's own resolver, made on first use so importing this module reads nothing. */
let processResolver:
  ((source?: AzureTokenSource) => Promise<string>) | undefined;

/**
 * An Azure Resource Manager access token from a source, or from the default
 * chain when none is given, in the order Azure's own libraries use:
 * `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` and `AZURE_CLIENT_SECRET`; then
 * `AZURE_FEDERATED_TOKEN_FILE` (AKS workload identity), read again for every
 * new token; then a managed identity, through the platform's
 * `IDENTITY_ENDPOINT` (Container Apps, App Service) or IMDS, user-assigned
 * when `AZURE_CLIENT_ID` is set. `AZURE_AUTHORITY_HOST` moves Entra ID for a
 * sovereign cloud. Tokens are cached and refreshed five minutes before they
 * expire, and concurrent calls share one fetch.
 *
 * @throws {ProviderError} `auth` when nothing yields a token or Entra ID refuses it; `throttled` on a 429; `transient` on a 5xx or no answer.
 */
export function resolveAzureToken(source?: AzureTokenSource): Promise<string> {
  processResolver ??= azureTokenResolver({
    env: process.env,
    fetch: (request) => fetch(request),
    readFile: (path) => Bun.file(path).text(),
    now: () => Date.now(),
  });
  return processResolver(source);
}
