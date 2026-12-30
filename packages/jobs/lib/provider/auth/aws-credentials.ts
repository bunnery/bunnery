/**
 * Where AWS credentials come from, without an SDK: the AWS SDKs' default
 * chain (environment keys, web identity, the container endpoint, IMDSv2), a
 * cross-account `AssumeRole`, or what the caller hands in.
 */
import { ProviderError } from "../errors";
import type { AwsCredentials } from "./sigv4";
import process from "node:process";
import { signAwsRequest } from "./sigv4";

/**
 * Where a provider's AWS credentials come from: fixed credentials, a function
 * returning them (called each time they are needed, so it caches its own),
 * or `{ assumeRole }`. Absent, the default chain.
 */
export type AwsCredentialSource =
  | AwsCredentials
  | (() => AwsCredentials | Promise<AwsCredentials>)
  | {
      /** A role to assume with STS `AssumeRole`, for a summoner in one account starting work in another. */
      readonly assumeRole: {
        /** The role's ARN, e.g. `"arn:aws:iam::123456789012:role/jobs-summoner"`. */
        readonly roleArn: string;
        /** The external id the role's trust policy requires, if it requires one. */
        readonly externalId?: string;
        /** The session's name, shown in CloudTrail. Defaults to `"bunnery-jobs"`. */
        readonly sessionName?: string;
        /** The credentials that call `AssumeRole`. Defaults to the default chain. */
        readonly credentials?: AwsCredentialSource;
      };
    };

/** The role an `{ assumeRole }` source names. */
type AssumeRole = Extract<
  AwsCredentialSource,
  { assumeRole: object }
>["assumeRole"];

/** What the chain reads from the world, replaced in tests. */
export interface CredentialWorld {
  /** The environment. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** `fetch`. */
  readonly fetch: (request: Request) => Promise<Response>;
  /** Reads a token file. */
  readonly readFile: (path: string) => Promise<string>;
  /** The clock, epoch ms. */
  readonly now: () => number;
}

/** Credentials are refreshed this long before they expire, as the AWS SDKs do. */
export const REFRESH_BEFORE_MS = 5 * 60_000;

/** How long one metadata call may take before the chain moves on: off EC2, IMDS never answers. */
const METADATA_TIMEOUT_MS = 1000;

/** The container credentials endpoint an ECS task's relative URI is on. */
const ECS_CREDENTIALS_HOST = "http://169.254.170.2";

/** IMDS, unless `AWS_EC2_METADATA_SERVICE_ENDPOINT` names another. */
const IMDS_ENDPOINT = "http://169.254.169.254";

/** What the container endpoint and IMDS answer. */
interface MetadataCredentials {
  AccessKeyId?: string;
  SecretAccessKey?: string;
  Token?: string;
  Expiration?: string;
  Code?: string;
}

/** An `auth` error that names what was tried, never a secret. */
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

/** Credentials from the environment's keys, or none. */
function fromEnv(env: CredentialWorld["env"]): AwsCredentials | undefined {
  const accessKeyId = env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = env.AWS_SECRET_ACCESS_KEY;
  if (!accessKeyId || !secretAccessKey) return undefined;
  const sessionToken = env.AWS_SESSION_TOKEN;
  return {
    accessKeyId,
    secretAccessKey,
    ...(sessionToken ? { sessionToken } : {}),
  };
}

/** A string, or `undefined` for anything else. */
function readStringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** A string member of a parsed JSON answer, or `undefined`. */
function readString(
  body: object,
  key: keyof MetadataCredentials,
): string | undefined {
  return readStringValue(Reflect.get(body, key));
}

/** Reads what the container endpoint or IMDS answered as JSON. */
function readMetadataCredentials(body: unknown): MetadataCredentials {
  if (typeof body !== "object" || body === null) {
    return {};
  }
  return {
    AccessKeyId: readString(body, "AccessKeyId"),
    SecretAccessKey: readString(body, "SecretAccessKey"),
    Token: readString(body, "Token"),
    Expiration: readString(body, "Expiration"),
    Code: readString(body, "Code"),
  };
}

/** Reads metadata credentials, refusing an answer without keys. */
function fromMetadata(
  body: MetadataCredentials,
  where: string,
): AwsCredentials {
  if (!body.AccessKeyId || !body.SecretAccessKey) {
    throw authError(
      `${where} answered without credentials${body.Code ? ` (${body.Code})` : ""}`,
      body.Code,
    );
  }
  const expiresAt =
    body.Expiration === undefined ? Number.NaN : Date.parse(body.Expiration);
  return {
    accessKeyId: body.AccessKeyId,
    secretAccessKey: body.SecretAccessKey,
    ...(body.Token ? { sessionToken: body.Token } : {}),
    ...(Number.isFinite(expiresAt) ? { expiresAt } : {}),
  };
}

/** A request that gives up after the metadata timeout. */
function timed(url: string, init: RequestInit = {}): Request {
  return new Request(url, {
    ...init,
    signal: AbortSignal.timeout(METADATA_TIMEOUT_MS),
  });
}

/** Credentials from the ECS task role or EKS Pod Identity, or none when neither is configured. */
async function fromContainer(
  world: CredentialWorld,
): Promise<AwsCredentials | undefined> {
  const { env } = world;
  const relative = env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI;
  const full = env.AWS_CONTAINER_CREDENTIALS_FULL_URI;
  if (!relative && !full) return undefined;
  const url = relative ? `${ECS_CREDENTIALS_HOST}${relative}` : full!;
  const headers = new Headers();
  const tokenFile = env.AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE;
  const token = tokenFile
    ? (await world.readFile(tokenFile)).trim()
    : env.AWS_CONTAINER_AUTHORIZATION_TOKEN;
  if (token) headers.set("authorization", token);
  const response = await world.fetch(timed(url, { headers }));
  if (!response.ok) {
    throw authError(
      `the container credentials endpoint answered ${response.status}`,
      undefined,
      response.status,
    );
  }
  return fromMetadata(
    readMetadataCredentials(await response.json()),
    "the container credentials endpoint",
  );
}

/** The first value of an XML element, unescaped. */
function xmlValue(xml: string, tag: string): string | undefined {
  const start = xml.indexOf(`<${tag}>`);
  if (start === -1) return undefined;
  const end = xml.indexOf(`</${tag}>`, start);
  if (end === -1) return undefined;
  return xml
    .slice(start + tag.length + 2, end)
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

/** The STS endpoint: the region's when one is set, else the global one. */
function stsEndpoint(env: CredentialWorld["env"]): {
  url: string;
  region: string;
} {
  const region = env.AWS_REGION || env.AWS_DEFAULT_REGION;
  return region
    ? { url: `https://sts.${region}.amazonaws.com/`, region }
    : { url: "https://sts.amazonaws.com/", region: "us-east-1" };
}

/** Reads an STS answer's credentials, mapping its errors onto provider kinds. */
async function readSts(
  response: Response,
  action: string,
): Promise<AwsCredentials> {
  const xml = await response.text();
  if (!response.ok) {
    const code = xmlValue(xml, "Code");
    const message = `STS ${action} failed with ${response.status}${code ? ` (${code})` : ""}`;
    if (code === "Throttling" || response.status === 429) {
      throw new ProviderError(message, "throttled", {
        status: response.status,
        ...(code ? { platformCode: code } : {}),
      });
    }
    throw authError(message, code, response.status);
  }
  const accessKeyId = xmlValue(xml, "AccessKeyId");
  const secretAccessKey = xmlValue(xml, "SecretAccessKey");
  const sessionToken = xmlValue(xml, "SessionToken");
  const expiration = xmlValue(xml, "Expiration");
  if (!accessKeyId || !secretAccessKey || !sessionToken) {
    throw authError(`STS ${action} answered without credentials`);
  }
  const expiresAt =
    expiration === undefined ? Number.NaN : Date.parse(expiration);
  return {
    accessKeyId,
    secretAccessKey,
    sessionToken,
    ...(Number.isFinite(expiresAt) ? { expiresAt } : {}),
  };
}

/** Credentials for a web identity (EKS IRSA): an unsigned `AssumeRoleWithWebIdentity`, or none when not configured. */
async function fromWebIdentity(
  world: CredentialWorld,
): Promise<AwsCredentials | undefined> {
  const { env } = world;
  const tokenFile = env.AWS_WEB_IDENTITY_TOKEN_FILE;
  const roleArn = env.AWS_ROLE_ARN;
  if (!tokenFile || !roleArn) return undefined;
  const token = (await world.readFile(tokenFile)).trim();
  const body = new URLSearchParams({
    Action: "AssumeRoleWithWebIdentity",
    Version: "2011-06-15",
    RoleArn: roleArn,
    RoleSessionName: env.AWS_ROLE_SESSION_NAME || "bunnery-jobs",
    WebIdentityToken: token,
  });
  const response = await world.fetch(
    new Request(stsEndpoint(env).url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    }),
  );
  return readSts(response, "AssumeRoleWithWebIdentity");
}

/** Credentials from EC2's instance profile through IMDSv2, or none when there is no instance metadata. */
async function fromImds(
  world: CredentialWorld,
): Promise<AwsCredentials | undefined> {
  const { env } = world;
  if (env.AWS_EC2_METADATA_DISABLED?.toLowerCase() === "true") return undefined;
  const base = (env.AWS_EC2_METADATA_SERVICE_ENDPOINT || IMDS_ENDPOINT).replace(
    /\/+$/,
    "",
  );
  let token: string;
  try {
    const answer = await world.fetch(
      timed(`${base}/latest/api/token`, {
        method: "PUT",
        headers: { "x-aws-ec2-metadata-token-ttl-seconds": "21600" },
      }),
    );
    if (!answer.ok) return undefined;
    token = await answer.text();
  } catch {
    return undefined;
  }
  const headers = { "x-aws-ec2-metadata-token": token };
  const roles = await world.fetch(
    timed(`${base}/latest/meta-data/iam/security-credentials/`, { headers }),
  );
  if (!roles.ok) {
    throw authError(
      `instance metadata has no role for this instance (${roles.status})`,
      undefined,
      roles.status,
    );
  }
  const role = (await roles.text()).split("\n")[0]?.trim();
  if (!role) throw authError("instance metadata has no role for this instance");
  const answer = await world.fetch(
    timed(
      `${base}/latest/meta-data/iam/security-credentials/${encodeURIComponent(role)}`,
      { headers },
    ),
  );
  if (!answer.ok) {
    throw authError(
      `instance metadata answered ${answer.status} for the role's credentials`,
      undefined,
      answer.status,
    );
  }
  return fromMetadata(
    readMetadataCredentials(await answer.json()),
    "instance metadata",
  );
}

/** The default chain, in the AWS SDKs' order. */
async function defaultChain(world: CredentialWorld): Promise<AwsCredentials> {
  const found =
    fromEnv(world.env) ??
    (await fromWebIdentity(world)) ??
    (await fromContainer(world)) ??
    (await fromImds(world));
  if (found === undefined) {
    throw authError(
      "no AWS credentials found: set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY, run with a role (an ECS task role, EKS IRSA or Pod Identity, an EC2 instance profile), or pass credentials",
    );
  }
  return found;
}

/** Whether credentials are still good for at least {@link REFRESH_BEFORE_MS}. */
function fresh(credentials: AwsCredentials, now: number): boolean {
  return (
    credentials.expiresAt === undefined ||
    credentials.expiresAt - REFRESH_BEFORE_MS > now
  );
}

/** A cache of one source's credentials, sharing a resolution in flight. */
class Cached {
  /** The credentials last resolved. */
  #value: AwsCredentials | undefined;
  /** The resolution in flight, which concurrent callers share. */
  #pending: Promise<AwsCredentials> | undefined;
  /** Resolves the source afresh. */
  readonly #load: () => Promise<AwsCredentials>;

  constructor(load: () => Promise<AwsCredentials>) {
    this.#load = load;
  }

  get(now: number): Promise<AwsCredentials> {
    if (this.#value !== undefined && fresh(this.#value, now))
      return Promise.resolve(this.#value);
    this.#pending ??= this.#load().then(
      (value) => {
        this.#value = value;
        this.#pending = undefined;
        return value;
      },
      (error: unknown) => {
        this.#pending = undefined;
        throw error;
      },
    );
    return this.#pending;
  }
}

/** Whether a source is fixed credentials. */
function isCredentials(source: AwsCredentialSource): source is AwsCredentials {
  return typeof source === "object" && "accessKeyId" in source;
}

/** Resolves credentials against a world: the chain and its caches. One per world. */
export function credentialResolver(
  world: CredentialWorld,
): (source?: AwsCredentialSource) => Promise<AwsCredentials> {
  const chain = new Cached(() => defaultChain(world));
  const roles = new WeakMap<AssumeRole, Cached>();
  const resolve = async (
    source?: AwsCredentialSource,
  ): Promise<AwsCredentials> => {
    if (source === undefined) return chain.get(world.now());
    if (typeof source === "function") return source();
    if (isCredentials(source)) {
      if (!source.accessKeyId || !source.secretAccessKey) {
        throw authError(
          "the credentials given have no accessKeyId or no secretAccessKey",
        );
      }
      return source;
    }
    const role = source.assumeRole;
    let cached = roles.get(role);
    if (cached === undefined) {
      cached = new Cached(async () => {
        const base = await resolve(role.credentials);
        const { url, region } = stsEndpoint(world.env);
        const body = new URLSearchParams({
          Action: "AssumeRole",
          Version: "2011-06-15",
          RoleArn: role.roleArn,
          RoleSessionName: role.sessionName ?? "bunnery-jobs",
          ...(role.externalId === undefined
            ? {}
            : { ExternalId: role.externalId }),
        });
        const request = await signAwsRequest(
          new Request(url, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: body.toString(),
          }),
          { credentials: base, region, service: "sts", now: world.now() },
        );
        return readSts(await world.fetch(request), "AssumeRole");
      });
      roles.set(role, cached);
    }
    return cached.get(world.now());
  };
  return resolve;
}

/** The process's own resolver, made on first use so importing this module reads nothing. */
let processResolver:
  ((source?: AwsCredentialSource) => Promise<AwsCredentials>) | undefined;

/**
 * AWS credentials from a source, or from the AWS SDKs' default chain when
 * none is given: `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` (with
 * `AWS_SESSION_TOKEN`); a web identity (EKS IRSA: `AWS_WEB_IDENTITY_TOKEN_FILE`
 * and `AWS_ROLE_ARN`); the container endpoint (an ECS task role, EKS Pod
 * Identity); then EC2's instance profile through IMDSv2. Temporary
 * credentials are cached and refreshed five minutes before they expire, and
 * concurrent calls share one resolution.
 *
 * `{ assumeRole: { roleArn, externalId? } }` calls STS `AssumeRole` with the
 * chain's credentials (or the role's own `credentials`), for a summoner in one
 * account starting work in another.
 *
 * @throws {ProviderError} `auth` when nothing yields credentials or STS refuses; `throttled` when STS throttles.
 */
export function resolveAwsCredentials(
  source?: AwsCredentialSource,
): Promise<AwsCredentials> {
  processResolver ??= credentialResolver({
    env: process.env,
    fetch: (request) => fetch(request),
    readFile: (path) => Bun.file(path).text(),
    now: () => Date.now(),
  });
  return processResolver(source);
}
