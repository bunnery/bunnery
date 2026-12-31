/**
 * Google Cloud access tokens without an SDK: a service-account key signed
 * into a JWT bearer grant, or the metadata server of the VM, Cloud Run
 * service or GKE pod it runs on.
 */
import type { CredentialWorld } from "./aws-credentials";
import type { AccessToken } from "./token-cache";
import process from "node:process";
import { ProviderError } from "../errors";
import { importRsaPrivateKey, signJwtRs256 } from "./jwt";
import {
  readField,
  readFinite,
  readMessage,
  readObject,
  readText,
} from "./read";
import { TokenCache } from "./token-cache";

/** The scope every token asks for: the Cloud Run Admin API needs it. */
export const GOOGLE_SCOPE = "https://www.googleapis.com/auth/cloud-platform";

/** The token endpoint a key without `token_uri` uses. */
const GOOGLE_TOKEN_URI = "https://oauth2.googleapis.com/token";

/** The metadata server's host, unless `GCE_METADATA_HOST` names another. */
const METADATA_HOST = "metadata.google.internal";

/** How long the metadata server may take before the chain gives up: off Google Cloud, it never answers. */
const METADATA_TIMEOUT_MS = 1000;

/** A signed assertion's lifetime; Google refuses one longer than an hour. */
const ASSERTION_LIFETIME_S = 3600;

/** The fields of a service-account key file that a token needs. */
export interface GoogleServiceAccountKey {
  /** `"service_account"`, as Google writes it. */
  readonly type?: string;
  /** The service account's address, e.g. `"summoner@project.iam.gserviceaccount.com"`. */
  readonly client_email: string;
  /** The PKCS #8 RSA private key, PEM-encoded. */
  readonly private_key: string;
  /** The token endpoint. Defaults to `https://oauth2.googleapis.com/token`. */
  readonly token_uri?: string;
}

/** Where a Google token comes from: a service-account key's fields, `{ metadata: true }` for the metadata server alone, or a function returning a token (called each time, so it caches its own). Absent, the default chain. */
export type GoogleTokenSource =
  | GoogleServiceAccountKey
  | { readonly metadata: true }
  | (() => string | Promise<string>);

/** What Google's token endpoints answer. */
interface TokenAnswer {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

/** A token endpoint's answer, read field by field: a field of another type reads as missing. */
function readTokenAnswer(value: unknown): TokenAnswer {
  const token = readField(value, "access_token", readText);
  const expires = readField(value, "expires_in", readFinite);
  const error = readField(value, "error", readText);
  const description = readField(value, "error_description", readText);
  return {
    ...(token === undefined ? {} : { access_token: token }),
    ...(expires === undefined ? {} : { expires_in: expires }),
    ...(error === undefined ? {} : { error }),
    ...(description === undefined ? {} : { error_description: description }),
  };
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

/** A token from a token endpoint's answer, or the error it names. */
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
  const seconds =
    typeof body.expires_in === "number" && body.expires_in > 0
      ? body.expires_in
      : ASSERTION_LIFETIME_S;
  return { token: body.access_token, expiresAt: now + seconds * 1000 };
}

/** Whether a value is a service-account key's fields. */
function isKey(value: unknown): value is GoogleServiceAccountKey {
  return (
    readField(value, "client_email", readText) !== undefined &&
    readField(value, "private_key", readText) !== undefined
  );
}

/** A token for a service-account key, through the JWT bearer grant. */
async function fromKey(
  key: GoogleServiceAccountKey,
  world: CredentialWorld,
): Promise<AccessToken> {
  const tokenUri = key.token_uri ?? GOOGLE_TOKEN_URI;
  const privateKey = await importRsaPrivateKey(key.private_key).catch(
    (error: unknown) => {
      throw authError(
        `the service-account key for ${key.client_email} has an unreadable private_key: ${readMessage(error)}`,
      );
    },
  );
  const iat = Math.floor(world.now() / 1000);
  const assertion = await signJwtRs256(
    {
      iss: key.client_email,
      scope: GOOGLE_SCOPE,
      aud: tokenUri,
      iat,
      exp: iat + ASSERTION_LIFETIME_S,
    },
    privateKey,
  );
  let response: Response;
  try {
    response = await world.fetch(
      new Request(tokenUri, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion,
        }).toString(),
      }),
    );
  } catch {
    throw new ProviderError(
      "Google's token endpoint did not answer",
      "transient",
    );
  }
  return readToken(response, "Google's token endpoint", world.now());
}

/** A token from the metadata server, or `undefined` when there is none (off Google Cloud). */
async function fromMetadata(
  world: CredentialWorld,
  required: boolean,
): Promise<AccessToken | undefined> {
  const host = world.env.GCE_METADATA_HOST ?? METADATA_HOST;
  let response: Response;
  try {
    response = await world.fetch(
      new Request(
        `http://${host}/computeMetadata/v1/instance/service-accounts/default/token`,
        {
          headers: { "metadata-flavor": "Google" },
          signal: AbortSignal.timeout(METADATA_TIMEOUT_MS),
        },
      ),
    );
  } catch {
    if (!required) return undefined;
    throw authError("Google's metadata server did not answer");
  }
  return readToken(response, "Google's metadata server", world.now());
}

/** The default chain: `GOOGLE_APPLICATION_CREDENTIALS`, then the metadata server. */
async function defaultChain(world: CredentialWorld): Promise<AccessToken> {
  const path = world.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (path) {
    let file: object | undefined;
    try {
      file = readObject(JSON.parse(await world.readFile(path)));
    } catch {
      throw authError(
        "GOOGLE_APPLICATION_CREDENTIALS names a file that could not be read as JSON",
      );
    }
    const type = readField(file, "type", readText);
    const typed = file !== undefined && Object.hasOwn(file, "type");
    if (!isKey(file) || (typed && type !== "service_account")) {
      throw authError(
        `GOOGLE_APPLICATION_CREDENTIALS holds ${typeof type === "string" ? `${/^[aeiou]/i.test(type) ? "an" : "a"} "${type}" credential` : "no service-account key"}: only a service-account key is supported`,
      );
    }
    return fromKey(file, world);
  }
  const found = await fromMetadata(world, false);
  if (found === undefined) {
    throw authError(
      "no Google credentials found: set GOOGLE_APPLICATION_CREDENTIALS to a service-account key, run on Google Cloud, or pass credentials",
    );
  }
  return found;
}

/** Resolves Google tokens against a world: the chain and its caches. One per world. */
export function googleTokenResolver(
  world: CredentialWorld,
): (source?: GoogleTokenSource) => Promise<string> {
  const chain = new TokenCache(() => defaultChain(world));
  const metadata = new TokenCache(async () => {
    const found = await fromMetadata(world, true);
    // `required` makes it throw rather than answer nothing.
    if (found === undefined)
      throw authError("Google's metadata server did not answer");
    return found;
  });
  const keys = new WeakMap<GoogleServiceAccountKey, TokenCache>();
  return async (source?: GoogleTokenSource): Promise<string> => {
    if (source === undefined) return chain.get(world.now());
    if (typeof source === "function") return source();
    if ("metadata" in source) return metadata.get(world.now());
    if (!isKey(source)) {
      throw authError(
        "the service-account key given has no client_email or no private_key",
      );
    }
    let cached = keys.get(source);
    if (cached === undefined) {
      cached = new TokenCache(() => fromKey(source, world));
      keys.set(source, cached);
    }
    return cached.get(world.now());
  };
}

/** The process's own resolver, made on first use so importing this module reads nothing. */
let processResolver:
  ((source?: GoogleTokenSource) => Promise<string>) | undefined;

/**
 * A Google Cloud access token, scope `cloud-platform`, from a source, or
 * from the default chain when none is given: the service-account key file
 * `GOOGLE_APPLICATION_CREDENTIALS` names, then the metadata server of the
 * Compute Engine VM, Cloud Run service or GKE pod it runs on
 * (`GCE_METADATA_HOST` moves it). A key is signed into a JWT bearer grant
 * at its `token_uri` with WebCrypto. Tokens are cached and refreshed five
 * minutes before they expire, and concurrent calls share one fetch.
 *
 * @throws {ProviderError} `auth` when nothing yields a token or Google refuses it; `throttled` on a 429; `transient` on a 5xx or no answer.
 */
export function resolveGoogleToken(
  source?: GoogleTokenSource,
): Promise<string> {
  processResolver ??= googleTokenResolver({
    env: process.env,
    fetch: (request) => fetch(request),
    readFile: (path) => Bun.file(path).text(),
    now: () => Date.now(),
  });
  return processResolver(source);
}
