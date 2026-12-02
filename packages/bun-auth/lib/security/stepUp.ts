/**
 * `sessionStepUp` (plan §8.2): bun-security's step-up from the better-auth
 * session's age. A sign-in makes a new session, so a session created within
 * `maxAge` is a recent proof of the user's credentials. It cannot ask which
 * factors made the session: better-auth 1.7 records none on it (a TOTP
 * sign-in's session has the same fields as a password one, plan evidence
 * E17), so there is no `factors` option yet; adding one later is
 * non-breaking.
 */
import type { BunRequest, Duration } from "@kingsleyweb/bun-common";
import { ConfigError } from "@kingsleyweb/bun-common/lib/errors";
import { toDurationMs } from "@kingsleyweb/bun-common/lib/utils/duration";
import { assertAuthInstance } from "../options";
import { resolveSession } from "../session";
import type { AuthInstance } from "../types";

/** Options for {@link sessionStepUp}. */
export interface SessionStepUpOptions {
  /**
   * How recent the session must be: created at most this long ago (`"10m"`,
   * `{ minutes: 10 }`). Required; more than zero.
   */
  readonly maxAge: Duration;
  /**
   * Where to send the operator to sign in again (a URL), for the `401` the
   * control plane answers when the session is older. Required.
   */
  readonly challenge: (req: BunRequest) => string;
  /**
   * Whether a session better-auth's admin plugin made to impersonate the
   * operator (`impersonatedBy` set) can pass, by `maxAge` like any other.
   * Default `false`: such a session is fresh, but the admin proved their own
   * credentials to make it, not the operator's.
   */
  readonly allowImpersonation?: boolean;
}

/** The step-up hook: the shape of bun-security's `StepUpHook`, so it is `createSecurityApi`'s `stepUp` as it is. */
export interface SessionStepUp {
  /** Whether the request's session belongs to `operator`, was created within `maxAge`, and (unless `allowImpersonation`) is not an impersonation (`impersonatedBy` set by better-auth's admin plugin). */
  readonly verify: (
    req: BunRequest,
    operator: {
      /** The operator's id: the session's user id. */
      readonly id: string;
      /** The operator's session id, when known: it must be the request's session. */
      readonly sessionId?: string;
    },
  ) => Promise<boolean>;
  /** Where to send the operator to sign in again. */
  readonly challenge: (req: BunRequest) => string;
}

/** Milliseconds since epoch of a session's `createdAt` (a `Date`, or a string or number from a store), or `NaN`. */
function createdAtMs(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string" || typeof value === "number") {
    return new Date(value).getTime();
  }
  return Number.NaN;
}

/**
 * `createSecurityApi`'s `stepUp` from the better-auth session: `verify`
 * holds when the request carries a session of the operator's (the same
 * session, when the operator names one) created within `maxAge`. An older
 * session is answered with `challenge`'s URL, where the app signs the user
 * in again, which makes a new session. A session the admin plugin made to
 * impersonate the operator (`impersonatedBy` set) does not hold, however
 * fresh (the admin proved their own credentials, not the operator's),
 * unless `allowImpersonation` is `true`.
 *
 * ```ts
 * stepUp: sessionStepUp(auth, { maxAge: "10m", challenge: (req) => `/sign-in?return=${encodeURIComponent(req.originalUrl)}` }),
 * ```
 */
export function sessionStepUp(
  auth: AuthInstance,
  options: SessionStepUpOptions,
): SessionStepUp {
  assertAuthInstance(auth, "sessionStepUp()");
  const where = "sessionStepUp()";
  if (typeof options !== "object" || options === null) {
    throw new ConfigError(
      `${where}: options with maxAge and challenge are required`,
    );
  }
  const maxAge = toDurationMs(options.maxAge, `${where}: maxAge`);
  if (!(maxAge > 0)) {
    throw new ConfigError(`${where}: maxAge must be more than zero`, {
      maxAge: options.maxAge,
    });
  }
  if (typeof options.challenge !== "function") {
    throw new ConfigError(
      `${where}: challenge is required: a function answering the URL where the operator signs in again`,
    );
  }
  const { challenge, allowImpersonation = false } = options;
  if (typeof allowImpersonation !== "boolean") {
    throw new ConfigError(`${where}: allowImpersonation must be a boolean`, {
      allowImpersonation,
    });
  }
  return {
    async verify(req, operator) {
      const found = await resolveSession(auth, req);
      if (found === null) return false;
      const user = found.user as { id?: unknown };
      const session = found.session as {
        id?: unknown;
        createdAt?: unknown;
        impersonatedBy?: unknown;
      };
      if (user.id !== operator.id) return false;
      // An admin plugin impersonation session is the operator's and fresh,
      // but nobody proved the operator's credentials to make it.
      if (
        !allowImpersonation &&
        session.impersonatedBy != null &&
        session.impersonatedBy !== ""
      ) {
        return false;
      }
      if (
        operator.sessionId !== undefined &&
        session.id !== operator.sessionId
      ) {
        return false;
      }
      const created = createdAtMs(session.createdAt);
      if (Number.isNaN(created)) return false;
      return Date.now() - created <= maxAge;
    },
    challenge: (req) => challenge(req),
  };
}
