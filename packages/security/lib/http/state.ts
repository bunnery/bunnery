/**
 * What the integration knows of each request, between its stages: the
 * facts, the decisions, the route's profile, and whether it has been
 * reported to `complete()`. Keyed by the `Request` as `Bun.serve` handed it
 * over, which @bunnery/common's route stage finds at `req.request`. `./serve`'s
 * `withSecurity` records it too, for the time its handler runs.
 */
import type { BunRequest } from "@bunnery/common";
import { bunRequestOf } from "@bunnery/common/lib/callerRequest";
import { wasCounted } from "../engine/countedDecisions";
import type { CaptchaCheck } from "../captcha/gate";
import type { CaptchaRequirement } from "../captcha/requirement";
import type { Decision } from "../engine/decision";
import type { RequestFacts } from "../engine/facts";
import type { Security } from "../engine/security";
import type { SecurityProfileMark } from "./profile";
import type { UniformMark } from "./uniform";

/** What the boot self-test's request went through. */
export interface SelfTestTrace {
  /** The early stage saw it. */
  early: boolean;
  /** The route stage saw it. */
  route: boolean;
  /** The before-write hook saw its answer. */
  write: boolean;
  /** A throttle of @bunnery/common's ran on it ahead of the route stage. */
  throttle: boolean;
  /** An error the engine threw while explaining it. */
  error: unknown;
}

/** One request's state. */
export interface RequestState {
  /** The engine that decided it: @bunnery/common's route stage's, or `withSecurity`'s on a plain `Bun.serve`. */
  readonly security: Security<BunRequest> | Security<Request>;
  /** The early stage's facts (no route, no caller). */
  facts: RequestFacts | undefined;
  /** The early stage's decision; tracked, so it holds the in-flight slot. */
  early: Decision | undefined;
  /** The route stage's facts (the matched route and the caller). */
  routeFacts: RequestFacts | undefined;
  /** The route stage's decision. */
  route: Decision | undefined;
  /** Whether routing found a route handler; `undefined` before the route stage ran. */
  routeMatched: boolean | undefined;
  /** The matched route's profile, if it has one. */
  profile: SecurityProfileMark | undefined;
  /** The matched route's uniform answers, if it has them. */
  uniform: UniformMark | undefined;
  /** The CAPTCHA the matched route requires in code (`requireCaptcha()`, `@RequireCaptcha()`), if any. */
  required: CaptchaRequirement | undefined;
  /** What the CAPTCHA gate made of the request, once it ran. */
  captcha: CaptchaCheck | undefined;
  /** When the request arrived, `performance.now()`. */
  readonly startedAt: number;
  /**
   * Whether the engine answered the request itself (a refusal, or a CAPTCHA
   * problem): a `uniformAuthResponse()` route sends that answer unchanged.
   */
  answered: boolean;
  /** Whether `complete()` has been called for it. */
  completed: boolean;
  /** Set for the boot self-test's own request. */
  selfTest: SelfTestTrace | undefined;
}

/** Every request's state, by its native `Request`. */
const STATES = new WeakMap<Request, RequestState>();

/** The state of `request`, created when `security` is given and none exists. */
export function stateOf(request: Request): RequestState | undefined {
  return STATES.get(request);
}

/** A fresh state for `request`. */
export function createState(
  request: Request,
  security: Security<BunRequest> | Security<Request>,
): RequestState {
  const state: RequestState = {
    security,
    facts: undefined,
    early: undefined,
    routeFacts: undefined,
    route: undefined,
    routeMatched: undefined,
    profile: undefined,
    uniform: undefined,
    required: undefined,
    captcha: undefined,
    startedAt: performance.now(),
    answered: false,
    completed: false,
    selfTest: undefined,
  };
  STATES.set(request, state);
  return state;
}

/**
 * Forgets `request`'s state once its answer is final, if it is still
 * `state`: a later state recorded for the same `Request` (handed to the
 * handler twice) is left to its own call.
 */
export function releaseState(request: Request, state: RequestState): void {
  if (STATES.get(request) === state) STATES.delete(request);
}

/** What {@link requestSecurity} tells the app about a request. */
export interface RequestSecurity {
  /** The latest decision: the route stage's once it ran, else the early stage's. */
  readonly decision: Decision | undefined;
  /** The facts that decision was made from. */
  readonly facts: RequestFacts | undefined;
  /** The matched route's profile name, if it has one. */
  readonly profile: string | undefined;
  /** Whether routing found a route handler; `undefined` before the route stage ran. */
  readonly routeMatched: boolean | undefined;
  /**
   * Whether @bunnery/security counts the request against a limit: a rate limit
   * (a preset's included) or a counted rule of `request` counted it, or the
   * login defences count its outcome (a `login` route, the attempted
   * username known). True in dry run too. `false` for a request it only
   * checked (lists, bans, request rules, …).
   */
  readonly counted: boolean;
  /**
   * What the CAPTCHA gate made of the request (its `outcome`, `rule` and
   * `provider`), once it ran: `undefined` before, and for a request it
   * never reached (refused earlier, or no `captcha` on the engine).
   */
  readonly captcha: CaptchaCheck | undefined;
}

/**
 * What @bunnery/security decided about a request, for the app's handlers: the
 * decision (its `tags`, `risk`, `hits`), the facts, the route's profile.
 * `undefined` for a request it has not seen.
 *
 * `req` is the `BunRequest`, its native `Request`, or the `Request` an app
 * passed to a socket-free `router.fetch(request)`, which serves a copy of it
 * (found with @bunnery/common's `bunRequestOf()`, as long as the app holds
 * that `Request`). Under `withSecurity()` the request is forgotten once its
 * answer is final.
 *
 * @example
 * ```ts
 * app.get("/x", (req, res) => {
 *   const tags = requestSecurity(req)?.decision?.tags ?? [];
 * });
 * ```
 */
export function requestSecurity(
  req: BunRequest | Request,
): RequestSecurity | undefined {
  const state = STATES.get(nativeOf(req));
  if (state === undefined) return undefined;
  return Object.freeze({
    decision: state.route ?? state.early,
    facts: state.route === undefined ? state.facts : state.routeFacts,
    profile: state.profile?.name,
    routeMatched: state.routeMatched,
    counted: wasCounted(state.early) || wasCounted(state.route),
    captcha: state.captcha,
  });
}

/**
 * The native request `req` names: a `BunRequest`'s own (`req.request`), the
 * copy a socket-free `fetch(request)` served for the caller's `Request`
 * ({@link bunRequestOf}), or the `Request` itself (a served one, `req.request`
 * passed back, or a request-like that `fetch()` serves as passed).
 */
function nativeOf(req: BunRequest | Request): Request {
  if (req instanceof Request) {
    return bunRequestOf(req)?.request ?? req;
  }
  // A request-like of another realm is not a `Request` here and has no
  // `request` of its own: `fetch()` served it as passed, so it is the key.
  return (req as Partial<BunRequest>).request ?? (req as unknown as Request);
}
