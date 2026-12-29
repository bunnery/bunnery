/**
 * AWS Signature Version 4 over a `Request`, for the JSON, REST-JSON and Query
 * APIs of services other than S3 (ECS, Lambda, STS), on WebCrypto.
 *
 * The canonical request follows AWS's signing guide: the method; the path as
 * it goes on the wire, normalised (no `.`, `..` or empty segments) and
 * URI-encoded once more, which is the "encoded twice" AWS asks of every
 * service but S3; the query's names and values decoded, encoded with AWS's
 * `UriEncode` (only `A-Z a-z 0-9 - . _ ~` left as they are) and sorted; every
 * header the request carries, lower-cased and trimmed, with runs of
 * whitespace in a value folded to one space; then the SHA-256 of the body.
 */

/** AWS credentials: an access key, its secret, and for temporary ones their session token. */
export interface AwsCredentials {
  /** The access key id, e.g. `"AKIDEXAMPLE"`. */
  readonly accessKeyId: string;
  /** The secret access key. Never logged and never sent: only signatures made with it are. */
  readonly secretAccessKey: string;
  /** The session token of temporary credentials (a role's), sent as `x-amz-security-token`. */
  readonly sessionToken?: string;
  /** When temporary credentials expire, epoch ms. Absent for long-lived keys. */
  readonly expiresAt?: number;
}

/** What {@link signAwsRequest} signs with. */
export interface SignAwsRequestOptions {
  /** The credentials to sign with. */
  readonly credentials: AwsCredentials;
  /** The AWS region the request goes to, e.g. `"eu-west-1"`. */
  readonly region: string;
  /** The signing name of the service, e.g. `"ecs"`, `"lambda"` or `"sts"`. */
  readonly service: string;
  /** The signing time, epoch ms. Defaults to now; AWS refuses a signature more than 5 minutes off its clock. */
  readonly now?: number;
}

/** Headers never signed: the HTTP client or a proxy may set or change them on the way. */
const UNSIGNED_HEADERS: ReadonlySet<string> = new Set([
  "authorization",
  "connection",
  "expect",
  "user-agent",
  "x-amzn-trace-id",
]);

/** The SHA-256 of no bytes, the payload hash of a request without a body. */
export const EMPTY_SHA256 =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/** Runs of whitespace inside a header value, folded to one space. */
const WHITESPACE_RUN = /\s+/g;

/** The characters `encodeURIComponent` leaves that SigV4's `UriEncode` escapes. */
const SUB_DELIMITERS = /[!'()*]/g;

/** Text to UTF-8 bytes. */
const ENCODER = new TextEncoder();

/** `UriEncode`: every byte but `A-Z a-z 0-9 - . _ ~` percent-encoded, in upper-case hex. */
export function uriEncode(value: string): string {
  return encodeURIComponent(value).replace(
    SUB_DELIMITERS,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * The canonical path of a path as it goes on the wire: `.` and empty segments
 * dropped, `..` taking the segment before it, a trailing slash kept, and each
 * segment `UriEncode`d.
 */
export function canonicalPath(path: string): string {
  const segments: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") segments.pop();
    else segments.push(uriEncode(segment));
  }
  if (segments.length === 0) return "/";
  return `/${segments.join("/")}${path.endsWith("/") ? "/" : ""}`;
}

/** Decodes a query component, or keeps it as written when it is not valid percent-encoding. */
function decodeComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Orders two strings by their UTF-16 code units, which for `UriEncode`d text is byte order. */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The canonical query of a URL's `search`: each name and value `UriEncode`d, sorted by name, then value. */
export function canonicalQuery(search: string): string {
  const query = search.startsWith("?") ? search.slice(1) : search;
  if (query === "") return "";
  const pairs: [string, string][] = [];
  for (const part of query.split("&")) {
    if (part === "") continue;
    const equals = part.indexOf("=");
    const name = equals === -1 ? part : part.slice(0, equals);
    const value = equals === -1 ? "" : part.slice(equals + 1);
    pairs.push([
      uriEncode(decodeComponent(name)),
      uriEncode(decodeComponent(value)),
    ]);
  }
  pairs.sort((a, b) => compare(a[0], b[0]) || compare(a[1], b[1]));
  return pairs.map(([name, value]) => `${name}=${value}`).join("&");
}

/** `20150830T123600Z`, the `x-amz-date` form of a time. */
export function amzDate(epochMs: number): string {
  const iso = new Date(epochMs).toISOString();
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
}

/** Bytes as lower-case hex. */
function hex(bytes: ArrayBuffer): string {
  return new Uint8Array(bytes).toHex();
}

/** The hex SHA-256 of bytes or text. */
export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === "string" ? ENCODER.encode(data) : data;
  return hex(await crypto.subtle.digest("SHA-256", bytes));
}

/** HMAC-SHA256 of text under a key. */
async function hmac(
  key: Uint8Array | ArrayBuffer,
  data: string,
): Promise<ArrayBuffer> {
  const imported = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", imported, ENCODER.encode(data));
}

/** What signing one request produces, kept apart from the `Request` so each step can be checked. */
export interface AwsSignature {
  /** The canonical request, the first step. */
  readonly canonicalRequest: string;
  /** The string to sign, the second step. */
  readonly stringToSign: string;
  /** The signature, in hex. */
  readonly signature: string;
  /** The `Authorization` header's value. */
  readonly authorization: string;
  /** The `x-amz-date` header's value. */
  readonly amzDate: string;
}

/** A request taken apart, what {@link signParts} reads. */
export interface AwsRequestParts {
  /** The method, e.g. `"POST"`. */
  readonly method: string;
  /** The host, with a port when it is not the scheme's default. */
  readonly host: string;
  /** The path as it goes on the wire. */
  readonly path: string;
  /** The query as it goes on the wire, with or without its `?`. */
  readonly search: string;
  /** The headers, by lower-case name; `host`, `x-amz-date` and `x-amz-security-token` are added. */
  readonly headers: Iterable<readonly [string, string]>;
  /** The hex SHA-256 of the body. */
  readonly payloadHash: string;
}

/** Signs a request's parts: the whole algorithm, without reading or building a `Request`. */
export async function signParts(
  parts: AwsRequestParts,
  options: SignAwsRequestOptions,
): Promise<AwsSignature> {
  const { credentials, region, service } = options;
  const date = amzDate(options.now ?? Date.now());
  const day = date.slice(0, 8);
  const headers = new Map<string, string>();
  for (const [name, value] of parts.headers) {
    const lower = name.toLowerCase();
    if (!UNSIGNED_HEADERS.has(lower)) {
      headers.set(lower, value.trim().replace(WHITESPACE_RUN, " "));
    }
  }
  headers.set("host", parts.host);
  headers.set("x-amz-date", date);
  if (credentials.sessionToken !== undefined) {
    headers.set("x-amz-security-token", credentials.sessionToken);
  }
  const names = [...headers.keys()].sort(compare);
  const signedHeaders = names.join(";");
  let canonicalHeaders = "";
  for (const name of names)
    canonicalHeaders += `${name}:${headers.get(name)}\n`;
  const canonicalRequest = [
    parts.method.toUpperCase(),
    canonicalPath(parts.path),
    canonicalQuery(parts.search),
    canonicalHeaders,
    signedHeaders,
    parts.payloadHash,
  ].join("\n");
  const scope = `${day}/${region}/${service}/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${date}\n${scope}\n${await sha256Hex(canonicalRequest)}`;
  const dayKey = await hmac(
    ENCODER.encode(`AWS4${credentials.secretAccessKey}`),
    day,
  );
  const key = await hmac(
    await hmac(await hmac(dayKey, region), service),
    "aws4_request",
  );
  const signature = hex(await hmac(key, stringToSign));
  return {
    canonicalRequest,
    stringToSign,
    signature,
    authorization: `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    amzDate: date,
  };
}

/**
 * Signs a request with AWS Signature Version 4 and returns a signed copy: its
 * headers plus `x-amz-date`, `x-amz-security-token` (for temporary
 * credentials) and `Authorization`. The body is read from a clone, so the
 * request given stays unread. Every header it carries is signed but
 * `user-agent`, `expect`, `connection` and `x-amzn-trace-id`, which the HTTP
 * client or a proxy may change. For services other than S3.
 *
 * ```ts
 * const request = await signAwsRequest(
 *   new Request("https://ecs.eu-west-1.amazonaws.com/", { method: "POST", headers, body }),
 *   { credentials: await resolveAwsCredentials(), region: "eu-west-1", service: "ecs" },
 * );
 * const response = await fetch(request);
 * ```
 */
export async function signAwsRequest(
  request: Request,
  options: SignAwsRequestOptions,
): Promise<Request> {
  const url = new URL(request.url);
  const body =
    request.body === null
      ? undefined
      : new Uint8Array(await request.clone().arrayBuffer());
  const signed = await signParts(
    {
      method: request.method,
      host: url.host,
      path: url.pathname,
      search: url.search,
      headers: request.headers,
      payloadHash:
        body === undefined || body.byteLength === 0
          ? EMPTY_SHA256
          : await sha256Hex(body),
    },
    options,
  );
  const headers = new Headers(request.headers);
  headers.set("x-amz-date", signed.amzDate);
  if (options.credentials.sessionToken !== undefined) {
    headers.set("x-amz-security-token", options.credentials.sessionToken);
  }
  headers.set("authorization", signed.authorization);
  return new Request(url.href, {
    method: request.method,
    headers,
    body,
    signal: request.signal,
    redirect: request.redirect,
  });
}
