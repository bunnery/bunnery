/**
 * The exceptions `SecurityGuard` refuses a request with in the route stage.
 */
import type { CaptchaCheck, Decision } from "@bunnery/security";
import { HttpException } from "@nestjs/common";

/** The reason phrase of each status a refusal can carry. */
const TITLES: Readonly<Record<number, string>> = {
  401: "Unauthorized",
  403: "Forbidden",
  429: "Too Many Requests",
  503: "Service Unavailable",
};

/**
 * A refusal by @bunnery/security's route stage (a limit keyed on the caller, a
 * listed or banned user, a canary credential, the CSRF check), thrown by
 * `SecurityGuard` into Nest's exception layer. Its response is the
 * problem body @bunnery/security answers with everywhere (`{ type, title,
 * status, code }`, never the rule's name), so the default filter sends it
 * as JSON; an app's own filter can render it from {@link decision}. The
 * guard sets `Retry-After` and `Cache-Control: no-store` on the response
 * before throwing, and Nest's filters answer on that response.
 */
export class SecurityRefusalException extends HttpException {
  constructor(
    /** The decision that refused the request: its status, code and hits. */
    readonly decision: Decision,
  ) {
    const status = decision.status ?? 403;
    super(
      {
        type: "about:blank",
        title: TITLES[status] ?? "Refused",
        status,
        code: decision.code ?? "blocked",
      },
      status,
    );
  }
}

/**
 * A CAPTCHA refusal (`captcha_required`, `captcha_failed`, or
 * `captcha_unavailable` with `503`), thrown by `SecurityGuard` once the
 * route stage admitted the request and the CAPTCHA check refused it.
 * The problem (the providers to show, in its `captcha`) is sent before the
 * exception reaches Nest's exception layer, so no filter can reshape the
 * `code` a client's widget acts on: {@link sent} is `true`, and a filter of
 * the app's own must leave the response alone, as Nest's does.
 */
export class SecurityCaptchaException extends HttpException {
  /** Whether the refusal was already sent: always `true`. */
  readonly sent = true;

  constructor(
    /** What the CAPTCHA check made of the request: its outcome, rule, provider and problem. */
    readonly check: CaptchaCheck,
  ) {
    const problem = check.problem;
    super(
      problem ?? {
        type: "about:blank",
        title: "Forbidden",
        status: 403,
        code: "captcha_required",
      },
      problem?.status ?? 403,
    );
  }
}
