/**
 * What `renderJob` shares between its calls: one authorised call to
 * Render's REST API through the call's `ctx.fetch`, Render's error table,
 * the start command's quoting, and the option checks.
 */
import type {
  ProviderCallContext,
  ProviderErrorKind,
} from "../../provider/index";
import type { JsonBody } from "./read";
import { ProviderError } from "../../provider/index";
import { readAny, readField, readObject, readText } from "./read";

/** The API's name, in messages. */
export const LABEL = "Render";

/**
 * The wait after a throttled answer that names none, in ms: Render's limits
 * are per minute, so a window has reset after one.
 */
export const THROTTLE_WAIT_MS = 60_000;

/** Render's error codes, by the kind each means. The code decides before the status. */
const BY_CODE: Readonly<Record<string, ProviderErrorKind>> = {
  insufficient_token_scope: "auth",
};

/** The kind an HTTP status means, for a body whose code the table does not know. */
function byStatus(status: number): ProviderErrorKind {
  if (status === 429) return "throttled";
  if (status === 401 || status === 403) return "auth";
  // Render documents no answer for a spent quota: a 402 is read as one.
  if (status === 402) return "quota";
  if (status === 400 || status === 404 || status === 422)
    return "misconfigured";
  return status === 409 ? "conflict" : "transient";
}

/** A code shaped like Render's: a word of letters, digits and `_ . : -`. */
const CODE = /^[a-z][\w.:-]{0,63}$/i;

/** A Render error body's code (`{ id, message, code? }`), when it is shaped like one. */
export function renderErrorCode(body: object | undefined): string | undefined {
  const code = readField(body, "code", readText);
  return code !== undefined && CODE.test(code) ? code : undefined;
}

/** RFC 9110 delay-seconds, and Render's `Ratelimit-Reset`. */
const SECONDS = /^\d{1,12}$/;

/** A `Ratelimit-Reset` above this is epoch seconds; at or under it, seconds from now. */
const EPOCH_FROM = 1_000_000_000;

/**
 * How long a throttled answer asks to wait, in ms: `Retry-After` first,
 * then `Ratelimit-Reset`. Render documents the latter as "UTC Epoch
 * Seconds", and its own example shows a small number, so a value that
 * cannot be a date is read as seconds from now.
 */
export function waitOf(response: Response, now: number): number | undefined {
  const retryAfter = response.headers.get("retry-after")?.trim() ?? "";
  if (SECONDS.test(retryAfter)) return Number(retryAfter) * 1_000;
  const reset = response.headers.get("ratelimit-reset")?.trim() ?? "";
  if (!SECONDS.test(reset)) return undefined;
  const value = Number(reset);
  return value > EPOCH_FROM ? Math.max(0, value * 1_000 - now) : value * 1_000;
}

/**
 * The `ProviderError` for a Render answer that was not OK. The message names
 * the status and the code only: Render's message can quote the request.
 */
export function renderError(
  response: Response,
  body: object | undefined,
  now: number,
): ProviderError {
  const platformCode = renderErrorCode(body);
  const kind =
    (platformCode !== undefined && Object.hasOwn(BY_CODE, platformCode)
      ? BY_CODE[platformCode]
      : undefined) ?? byStatus(response.status);
  const wait =
    kind === "throttled" || kind === "quota"
      ? waitOf(response, now)
      : undefined;
  const retryAfterMs =
    wait ?? (kind === "throttled" ? THROTTLE_WAIT_MS : undefined);
  return new ProviderError(
    `${LABEL} answered ${response.status}${platformCode === undefined ? "" : ` ${platformCode}`}`,
    kind,
    {
      ...(platformCode === undefined ? {} : { platformCode }),
      status: response.status,
      ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    },
  );
}

/** What one call needs. */
export interface RenderCall {
  /** The API key, sent as a bearer token. */
  readonly apiKey: string;
  /** The URL called. */
  readonly url: string;
  /** The method. Defaults to `GET`. */
  readonly method?: string;
  /** The JSON body, when there is one. */
  readonly body?: JsonBody;
}

/** What a call answered: the response and its body read as JSON (or `undefined`). */
export interface RenderAnswer {
  /** The response, its body read. */
  readonly response: Response;
  /** Its body as a JSON object, or `undefined` when empty, not JSON or not an object. */
  readonly body: object | undefined;
}

/**
 * One call with the API key through `ctx.fetch` and `ctx.signal`, as every
 * platform call must go. A network failure is `transient`; an abort, the
 * controller's own timeout, goes through as it is.
 */
export async function renderCall(
  call: RenderCall,
  ctx: ProviderCallContext,
): Promise<RenderAnswer> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${call.apiKey}`,
    accept: "application/json",
  };
  if (call.body !== undefined) headers["content-type"] = "application/json";
  let response: Response;
  try {
    response = await ctx.fetch(
      new Request(call.url, {
        method: call.method ?? "GET",
        headers,
        ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new ProviderError(`${LABEL} did not answer`, "transient", {
      cause: error,
    });
  }
  const text = await response.text();
  let body: object | undefined;
  try {
    body = text === "" ? undefined : readObject(JSON.parse(text));
  } catch {
    body = undefined;
  }
  return { response, body };
}

/** The characters a POSIX shell gives no meaning to, in a word that is not the first. */
const SHELL_SAFE = /^[\w@%+=:,./-]+$/;

/**
 * One argument as a POSIX shell reads it back unchanged: as it is when
 * every character is plain (every summon argument is), so the command
 * works whether or not a shell runs it; else in single quotes, each `'`
 * written `'\''`.
 */
export function shellWord(argument: string): string {
  return SHELL_SAFE.test(argument)
    ? argument
    : `'${argument.replaceAll("'", "'\\''")}'`;
}

/** The start command: the configured one, then each argument as a word of its own. */
export function startCommand(command: string, argv: readonly string[]): string {
  let line = command;
  for (const argument of argv) line += ` ${shellWord(argument)}`;
  return line;
}

/** One validation issue, the shape `toStandardSchema` takes. */
export interface Issue {
  /** What is wrong. */
  message: string;
  /** The option it is about. */
  path: string[];
}

/** Checks a required non-empty string option against a pattern, recording an issue when it fails. */
export function requiredString(
  given: object,
  name: string,
  issues: Issue[],
  pattern: RegExp,
  shape: string,
): string {
  const value = readField(given, name, readAny);
  if (typeof value !== "string" || value.length === 0) {
    issues.push({ message: `${name} is required`, path: [name] });
    return "";
  }
  if (!pattern.test(value)) {
    issues.push({ message: `${name} must be ${shape}`, path: [name] });
  }
  return value;
}

/** Checks an optional string option against a pattern; `undefined` when absent. */
export function optionalString(
  given: object,
  name: string,
  issues: Issue[],
  pattern: RegExp,
  shape: string,
): string | undefined {
  const value = readField(given, name, readAny);
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !pattern.test(value)) {
    issues.push({ message: `${name} must be ${shape}`, path: [name] });
    return undefined;
  }
  return value;
}

/** Checks an optional duration in ms within `[min, max]`. */
export function optionalMs(
  given: object,
  name: string,
  fallback: number,
  min: number,
  max: number,
  issues: Issue[],
): number {
  const value = readField(given, name, readAny);
  if (value === undefined) return fallback;
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  ) {
    issues.push({
      message: `${name} must be a whole number of ms from ${min} to ${max}`,
      path: [name],
    });
    return fallback;
  }
  return value;
}

/** Checks the optional `endpoint`: an absolute http(s) URL, without its trailing slash. */
export function endpointOption(
  given: object,
  fallback: string,
  issues: Issue[],
): string {
  const value = readField(given, "endpoint", readAny);
  if (value === undefined) return fallback;
  const url = typeof value === "string" ? URL.parse(value) : null;
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) {
    issues.push({
      message: "endpoint must be an http(s) URL",
      path: ["endpoint"],
    });
    return fallback;
  }
  return url.href.replace(/\/+$/, "");
}
