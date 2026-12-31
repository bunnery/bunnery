/**
 * Whether a request is counted by two rate limiters: better-auth's own and
 * one of bunnery's, @bunnery/security's or a @bunnery/common `throttle()` ahead of
 * the handler (one owner per concern). @bunnery/auth only warns; it
 * never turns either off.
 *
 * @bunnery/security is an optional peer, so it is loaded lazily, once, and only
 * when better-auth's limiter is on: an app without it loads nothing.
 */
import type { BunRequest } from "@bunnery/common";
import { createRequire } from "node:module";
import { getThrottleResults } from "@bunnery/common/lib/throttle";
import type { AuthInstance } from "./types";

/** The @bunnery/security entry whose `requestSecurity()` says whether it counted a request. */
export const SECURITY_ENTRY = "@bunnery/security/http";

/**
 * What @bunnery/auth uses of @bunnery/security: whether a limit of its own counted a
 * request, `undefined` for one it has not seen.
 */
export type RequestSecurityProbe = (request: Request) =>
  | {
      /** Whether a limit counted it; absent in 3.4.0 and older, which do not say. */
      readonly counted?: boolean;
      /** What its CAPTCHA check made of the request; absent before 4.4.0, or when none ran. */
      readonly captcha?: {
        /** The outcome (`passed`, `failed`, …). */
        readonly outcome: string;
        /** The CAPTCHA rule that covered it. */
        readonly rule?: string | undefined;
      };
    }
  | undefined;

/** Loads @bunnery/security's `requestSecurity`, or answers `undefined` when it is not installed. */
export type SecurityLoader = () => RequestSecurityProbe | undefined;

/** The default loader: `require` from this package, so it finds the app's copy. */
export const loadRequestSecurity: SecurityLoader = () => {
  try {
    return readProbe(createRequire(import.meta.url)(SECURITY_ENTRY));
  } catch {
    return undefined;
  }
};

/** @bunnery/security's `requestSecurity` export of a loaded module, when it is a function. */
function readProbe(loaded: unknown): RequestSecurityProbe | undefined {
  if (typeof loaded !== "object" || loaded === null) return undefined;
  return readFunction(
    Object.getOwnPropertyDescriptor(loaded, "requestSecurity")?.value,
  );
}

/** `value` when it is a function: `requestSecurity`, which only a call can check further. */
function readFunction(value: unknown): RequestSecurityProbe | undefined {
  return isProbe(value) ? value : undefined;
}

/** Whether `value` is a function, as `requestSecurity` is. */
function isProbe(value: unknown): value is RequestSecurityProbe {
  return typeof value === "function";
}

/**
 * A per-mount check: resolves, for each request, which other limiter counted
 * it while better-auth's own is on (`undefined` when none, or when
 * better-auth's is off). Stops asking once `done()` is called.
 */
export interface LimiterCheck {
  /** The other limiter's name, or `undefined`. */
  check: (req: BunRequest | Request) => Promise<string | undefined>;
  /** Stop checking (the warning has been logged). */
  done: () => void;
}

/** Makes the per-mount {@link LimiterCheck}. */
export function createLimiterCheck(
  auth: AuthInstance,
  load: SecurityLoader = loadRequestSecurity,
): LimiterCheck {
  let finished = false;
  let enabled: Promise<boolean> | undefined;
  let probe: RequestSecurityProbe | null | undefined;
  return {
    async check(req) {
      if (finished) return undefined;
      enabled ??= auth.$context.then(
        (context) => context.rateLimit.enabled,
        () => false,
      );
      if (!(await enabled)) {
        finished = true;
        return undefined;
      }
      const request = req instanceof Request ? req : req.request;
      if (!(req instanceof Request) && getThrottleResults(req) !== undefined) {
        return "a @bunnery/common throttle()";
      }
      if (probe === undefined) probe = load() ?? null;
      const seen = probe?.(request);
      // A @bunnery/security that does not say whether it counted (3.4.0) may have.
      return seen === undefined || seen.counted === false
        ? undefined
        : "bun-security";
    },
    done() {
      finished = true;
    },
  };
}
