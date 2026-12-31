/**
 * `@bunnery/security/client`: CAPTCHAs for `@bunnery/client`, as two
 * middleware. Browser-safe. Its types need `@bunnery/client`, an optional
 * peer only this entry uses.
 *
 * - {@link captchaRetry}: on a CAPTCHA refusal, has the CAPTCHA solved
 *   and sends the request once more with the token;
 * - {@link captchaToken}: puts a token on a request before it is sent
 *   (reCAPTCHA v3, an invisible Turnstile).
 *
 * @example
 * ```ts
 * import { createClient } from "@bunnery/client";
 * import { solveCaptchaProblem } from "@bunnery/security/challenge/browser";
 * import { captchaRetry } from "@bunnery/security/client";
 *
 * const api = createClient<Routes>({
 *   middleware: [
 *     captchaRetry({ solve: (problem) => solveCaptchaProblem(problem, { element, nonce }) }),
 *   ],
 * });
 * ```
 */
import type { ClientMiddleware, RequestContext } from "@bunnery/client";
import {
  CAPTCHA_PROVIDER_HEADER,
  DEFAULT_CAPTCHA_HEADER,
  isCaptchaProblem,
} from "../challenge/browser/captchaProblem";
import type {
  CaptchaProblem,
  CaptchaSolution,
} from "../challenge/browser/captchaProblem";

/** Options for {@link captchaRetry}. */
export interface CaptchaRetryOptions {
  /**
   * Solves a refusal's CAPTCHA (the app shows the widget):
   * `solveCaptchaProblem(problem, { element, nonce })` does, for every
   * built-in provider. `undefined` gives up: the refusal is returned as it
   * came. Called once per refused request.
   */
  readonly solve: (
    problem: CaptchaProblem,
    ctx: RequestContext,
  ) => CaptchaSolution | undefined | Promise<CaptchaSolution | undefined>;
}

/** Whether a call's body is a stream, which cannot be sent twice. */
function streamed(ctx: RequestContext): boolean {
  return (
    typeof ReadableStream !== "undefined" &&
    ctx.options.body instanceof ReadableStream
  );
}

/** A refused response's CAPTCHA problem, when it is one to solve. */
async function problemOf(
  response: Response,
): Promise<CaptchaProblem | undefined> {
  if (response.status !== 403) return undefined;
  if (!(response.headers.get("content-type") ?? "").includes("json"))
    return undefined;
  const body = await response
    .clone()
    .json()
    .catch(() => undefined);
  return isCaptchaProblem(body) &&
    (body.code === "captcha_required" || body.code === "captcha_failed")
    ? body
    : undefined;
}

/**
 * A `@bunnery/client` middleware for CAPTCHA rules: on a `403` with
 * `code: "captcha_required"`, or `captcha_failed` (which carries a fresh
 * challenge), it calls `solve(problem)` and sends the request once more
 * with the token in the refusal's header and the provider in
 * `x-captcha-provider`. Whatever that second attempt gets is returned.
 *
 * Not retried: a request whose body is a stream (it cannot be sent
 * twice), a refusal that names no header (the server reads the token
 * from the body: post it in the provider's field), `captcha_unavailable`,
 * and anything else.
 *
 * Put it before a middleware that rewrites the request (such as
 * `encryptRoutes()`), so the retry goes through it again.
 */
export function captchaRetry(options: CaptchaRetryOptions): ClientMiddleware {
  if (typeof options?.solve !== "function") {
    throw new TypeError("captchaRetry(): solve must be a function");
  }
  const { solve } = options;
  return async (ctx, next) => {
    const original = ctx.request;
    const stream = streamed(ctx);
    // The body is read when the request is sent: keep a copy to send again.
    const spare =
      stream || original.body === null ? undefined : original.clone();
    const response = await next();
    if (stream) return response;
    const problem = await problemOf(response);
    if (problem?.captcha.header === undefined) return response;
    const solution = await solve(problem, ctx);
    if (solution === undefined) return response;
    await response.body?.cancel();
    const headers = new Headers(original.headers);
    headers.set(solution.header, solution.token);
    if (solution.provider !== undefined)
      headers.set(CAPTCHA_PROVIDER_HEADER, solution.provider);
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- @types/bun before 1.5.0 types Request.clone() as undici's Request, which Bun's Request constructor refuses; one class at run time
    ctx.request = new Request((spare ?? original) as Request, { headers });
    return next();
  };
}

/**
 * A `@bunnery/client` middleware that puts a CAPTCHA token on a request
 * before it is sent, for a token the page can make at once: reCAPTCHA v3
 * (`executeRecaptcha()`), an invisible Turnstile. `getToken(ctx)` returns
 * the token (sent in `x-captcha-response`), a {@link CaptchaSolution}
 * naming the header and provider, or `undefined` for a request that needs
 * none. A request that already carries the header is left as it is.
 */
export function captchaToken(
  getToken: (
    ctx: RequestContext,
  ) =>
    | string
    | CaptchaSolution
    | undefined
    | Promise<string | CaptchaSolution | undefined>,
): ClientMiddleware {
  if (typeof getToken !== "function") {
    throw new TypeError("captchaToken(): getToken must be a function");
  }
  return async (ctx, next) => {
    const given = await getToken(ctx);
    if (given === undefined) return next();
    const solution: CaptchaSolution =
      typeof given === "string"
        ? { header: DEFAULT_CAPTCHA_HEADER, token: given }
        : given;
    const { headers } = ctx.request;
    if (!headers.has(solution.header)) {
      headers.set(solution.header, solution.token);
      if (solution.provider !== undefined)
        headers.set(CAPTCHA_PROVIDER_HEADER, solution.provider);
    }
    return next();
  };
}
