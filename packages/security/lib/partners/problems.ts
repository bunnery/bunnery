/**
 * What a refused partner call is answered: problem+json with the `code` a
 * partner acts on, and for the token's problems the `WWW-Authenticate`
 * challenge RFC 6750 and RFC 9449 ask for.
 */
import type { BunResponse } from "@bunnery/common";
import type { JsonObject } from "@bunnery/contract";
import type { PartnerProblem } from "./types";

/** The DPoP algorithms a proof may use, as a challenge's `algs` lists them. */
export const DPOP_ALGS = 'algs="EdDSA ES256"';

/** How long a client waits before trying again when the replay store is down, in seconds. */
export const RETRY_AFTER_SECONDS = 5;

/** Each problem's status and default text. */
const PROBLEMS: Readonly<
  Record<PartnerProblem, readonly [status: number, detail: string]>
> = {
  "token-missing": [401, "The request has no access token."],
  "token-invalid": [401, "The access token is not valid."],
  "client-unknown": [401, "The access token's client is not known."],
  "client-inactive": [401, "The access token's client is switched off."],
  "client-below-floor": [
    401,
    "This client must use a client certificate, request signing or DPoP before it may call.",
  ],
  "address-not-allowed": [403, "This client may not call from this address."],
  "certificate-missing": [
    401,
    "The access token is bound to a client certificate, and the request came without one.",
  ],
  "certificate-binding-mismatch": [
    401,
    "The access token is not bound to the client certificate the request came with.",
  ],
  "dpop-required": [
    401,
    "The access token must be sent with the DPoP scheme and a DPoP proof.",
  ],
  "dpop-proof-invalid": [401, "The DPoP proof is not valid."],
  "dpop-key-mismatch": [
    401,
    "The DPoP proof is signed with another key than the one the access token is bound to.",
  ],
  "dpop-token-predates-requirement": [
    401,
    "The access token was issued before this client had to bind its tokens: request a new one.",
  ],
  "dpop-replay": [
    401,
    "The DPoP proof was already used: make a new one for each request.",
  ],
  "signature-missing": [401, "The request signature is not valid (missing)."],
  "signature-malformed": [
    401,
    "The request signature is not valid (malformed).",
  ],
  "signature-components": [
    401,
    "The request signature is not valid (components).",
  ],
  "signature-algorithm": [
    401,
    "The request signature is not valid (algorithm).",
  ],
  "signature-window": [401, "The request signature is not valid (window)."],
  "signature-unknown-key": [
    401,
    "The request signature is not valid (unknown key).",
  ],
  "signature-invalid": [401, "The request signature is not valid (invalid)."],
  "signature-digest": [401, "The request signature is not valid (digest)."],
  "signature-replay": [
    401,
    "The request signature is not valid (replay): its nonce was already used.",
  ],
  "replay-store-unavailable": [
    503,
    "The server cannot check requests for replays right now: try again shortly.",
  ],
};

/** The text every refusal of a status gets under `uniformErrors`. */
const UNIFORM: Readonly<Record<number, string>> = {
  401: "The request could not be authenticated.",
  403: "The request is not allowed.",
  503: "The service is unavailable: try again shortly.",
};

/** The reason phrase of each status. */
const TITLES: Readonly<Record<number, string>> = {
  401: "Unauthorized",
  403: "Forbidden",
  503: "Service Unavailable",
};

/** The status a problem is answered with. */
export function statusOf(code: PartnerProblem): number {
  return PROBLEMS[code][0];
}

/**
 * The `WWW-Authenticate` challenge for `code`, or `undefined` when it takes
 * none. `scheme` is the one the call's `Authorization` used, if any.
 */
export function challengeFor(
  code: PartnerProblem,
  scheme: "Bearer" | "DPoP" | undefined,
): string | undefined {
  switch (code) {
    case "token-missing":
      if (scheme === undefined) return `Bearer, DPoP ${DPOP_ALGS}`;
      return scheme === "DPoP" ? `DPoP ${DPOP_ALGS}` : "Bearer";
    case "token-invalid":
    case "client-unknown":
    case "client-inactive":
    case "certificate-missing":
    case "certificate-binding-mismatch":
      return scheme === "DPoP"
        ? `DPoP error="invalid_token", ${DPOP_ALGS}`
        : 'Bearer error="invalid_token"';
    case "dpop-required":
    case "dpop-key-mismatch":
    case "dpop-token-predates-requirement":
      return `DPoP error="invalid_token", ${DPOP_ALGS}`;
    case "dpop-proof-invalid":
    case "dpop-replay":
      return `DPoP error="invalid_dpop_proof", ${DPOP_ALGS}`;
    default:
      return undefined;
  }
}

/** How a refusal is written. */
export interface RefusalStyle {
  /** One text per status instead of one per problem. */
  readonly uniform: boolean;
}

/**
 * Answers `res` with the refusal `code`: its status, problem+json
 * `{ type, title, status, code, detail }` (plus `base` when given),
 * `Cache-Control: no-store`, and its challenge or `Retry-After`.
 * `reason` is appended to the default text, for a partner to act on.
 */
export function refuse(
  res: BunResponse,
  code: PartnerProblem,
  style: RefusalStyle,
  scheme: "Bearer" | "DPoP" | undefined,
  reason?: string,
  base?: string,
): void {
  const [status, text] = PROBLEMS[code];
  const detail = style.uniform
    ? UNIFORM[status]
    : reason === undefined
      ? text
      : `${text.slice(0, -1)}: ${reason}.`;
  const body: JsonObject = {
    type: "about:blank",
    title: TITLES[status],
    status,
    code,
    detail,
  };
  if (base !== undefined && !style.uniform) body.base = base;
  const challenge = challengeFor(code, scheme);
  res.status(status);
  res.setHeader("Content-Type", "application/problem+json");
  res.setHeader("Cache-Control", "no-store");
  if (challenge !== undefined) res.setHeader("WWW-Authenticate", challenge);
  if (status === 503) res.setHeader("Retry-After", String(RETRY_AFTER_SECONDS));
  res.send(JSON.stringify(body));
}
