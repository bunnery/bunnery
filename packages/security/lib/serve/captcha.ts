/**
 * What every integration does with the inline CAPTCHA gate, in one place:
 * a token reader over a request's headers and its parsed body, a plain
 * `Request`'s body read from a bounded clone, and the remembered pass's
 * cookie added to an answer.
 */
import type { CaptchaTokenReader } from "../captcha/gate";
import type { Decision } from "../engine/decision";

/** The most of a body read for a token on a plain `Bun.serve`: the challenge answer's cap. */
export const MAX_CAPTCHA_BODY = 16_384;

/** A body with no fields. */
const NO_FIELDS: Readonly<Record<string, unknown>> = Object.freeze({});

/** A reader over `headers` and an already-parsed `body` (an object, or anything else for none). */
export function tokenReader(
  headers: Headers,
  body: unknown,
): CaptchaTokenReader {
  const fields =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Readonly<Record<string, unknown>>)
      : NO_FIELDS;
  return {
    header: (name) => headers.get(name),
    field: (name) => (Object.hasOwn(fields, name) ? fields[name] : undefined),
  };
}

/**
 * The fields of `request`'s form or JSON body, read from a clone and only
 * when it is at most {@link MAX_CAPTCHA_BODY} bytes; `undefined` for any
 * other body (none, too long, another type, malformed). The request's own
 * body is left for the handler.
 */
export async function bodyFields(
  request: Request,
): Promise<Readonly<Record<string, unknown>> | undefined> {
  if (request.body === null || request.bodyUsed) return undefined;
  const type = request.headers.get("content-type") ?? "";
  const json = type.includes("application/json");
  if (!json && !type.includes("application/x-www-form-urlencoded")) {
    return undefined;
  }
  const length = Number(request.headers.get("content-length") ?? "0");
  if (!(length <= MAX_CAPTCHA_BODY)) return undefined;
  let text: string | undefined;
  try {
    text = await readCapped(request.clone().body);
  } catch {
    return undefined;
  }
  if (text === undefined) return undefined;
  if (!json) return Object.fromEntries(new URLSearchParams(text));
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** A body's text; `undefined` once it passes {@link MAX_CAPTCHA_BODY} bytes (a chunked body sends no length). */
async function readCapped(
  body: ReadableStream<Uint8Array> | null,
): Promise<string | undefined> {
  if (body === null) return "";
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    bytes += chunk.byteLength;
    if (bytes > MAX_CAPTCHA_BODY) return undefined;
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

/**
 * The decision the CAPTCHA check reads for a request two stages admitted
 * (`./http`'s early and route stages): the route stage's, made `captcha`
 * when the early stage decided it (an address's CAPTCHA ban, a challenge
 * answered inline), with the higher of the two risks (the bot signals are
 * read early).
 */
export function admittedWith(
  early: Decision | undefined,
  route: Decision | undefined,
): Decision | undefined {
  if (early === undefined) return route;
  if (route === undefined) return early;
  const action =
    early.action === "captcha" && route.action !== "captcha"
      ? "captcha"
      : route.action;
  return action === route.action && early.risk <= route.risk
    ? route
    : { ...route, action, risk: Math.max(early.risk, route.risk) };
}

/** `answer` with `cookie` added as a `Set-Cookie` (a copy when its headers are immutable). */
export function withCookie<T>(answer: T, cookie: string | undefined): T {
  if (cookie === undefined || !(answer instanceof Response)) return answer;
  try {
    answer.headers.append("set-cookie", cookie);
    return answer;
  } catch {
    const copy = new Response(answer.body, answer);
    copy.headers.append("set-cookie", cookie);
    return copy as T;
  }
}
