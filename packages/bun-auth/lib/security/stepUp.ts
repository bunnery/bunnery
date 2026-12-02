/**
 * `sessionStepUp` (plan §8.2): bun-security's step-up from the better-auth
 * session's age. A sign-in makes a new session, so a session created within
 * `maxAge` is a recent proof of the user's credentials. With `factors` it
 * also asks which factors made the session: better-auth 1.7 records none
 * (E17), so they come from bun-auth's `sessionFactors()` plugin (E18), which
 * the app adds to its `plugins`; without it `factors` is refused.
 */
import type { BunRequest, Duration } from "@kingsleyweb/bun-common";
import { ConfigError } from "@kingsleyweb/bun-common/lib/errors";
import { toDurationMs } from "@kingsleyweb/bun-common/lib/utils/duration";
import { assertAuthInstance } from "../options";
import { resolveSession } from "../session";
import type { AuthInstance } from "../types";
import type { AuthFactor } from "./factors";
import {
  AUTH_FACTORS,
  isAuthFactor,
  recordedFactors,
  SESSION_FACTORS_PLUGIN_ID,
} from "./factors";

/** Options for {@link sessionStepUp}. */
export interface SessionStepUpOptions {
  /**
   * How recent the session must be: created at most this long ago (`"10m"`,
   * `{ minutes: 10 }`). Required; more than zero.
   */
  readonly maxAge: Duration;
  /**
   * Where to send the operator to sign in again (a URL), for the `401` the
   * control plane answers when the session is older: a URL, or a function
   * answering one per request. Required; there is no default, since the page
   * is the app's (bun-ui's security UI serves one at `ui.stepUpUrl`, over
   * `stepUpHandler`'s routes).
   *
   * ```ts
   * challenge: "/security/step-up"
   * challenge: (req) => `/sign-in?return=${encodeURIComponent(req.originalUrl)}`
   * ```
   */
  readonly challenge: string | ((req: BunRequest) => string);
  /**
   * Whether a session better-auth's admin plugin made to impersonate the
   * operator (`impersonatedBy` set) can pass, by `maxAge` like any other.
   * Default `false`: such a session is fresh, but the admin proved their own
   * credentials to make it, not the operator's.
   */
  readonly allowImpersonation?: boolean;
  /**
   * The factors the session must have been made with, recorded by the
   * `sessionFactors()` plugin (required in `auth.options.plugins` when this
   * is set). Any one entry passing is enough: a factor (`"passkey"`) needs
   * that factor, an array (`["password", "totp"]`) needs all of its factors.
   * So "all of" is an array inside the list: a password **and** a TOTP code
   * is `[["password", "totp"]]`, while `["password", "totp"]` is two
   * alternatives, either of which passes alone. A session with none
   * recorded fails. Default: none asked, the session's age alone decides.
   *
   * ```ts
   * factors: [["password", "totp"]]              // a password and a TOTP code
   * factors: [["password", "totp"], "passkey"]   // that, or a passkey
   * ```
   */
  readonly factors?: readonly (AuthFactor | readonly AuthFactor[])[];
}

/** The step-up hook: the shape of bun-security's `StepUpHook`, so it is `createSecurityApi`'s `stepUp` as it is. */
export interface SessionStepUp {
  /** Whether the request's session belongs to `operator`, was created within `maxAge`, is not an impersonation (`impersonatedBy` set by better-auth's admin plugin) unless `allowImpersonation`, and, with `factors`, was made with them. */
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
 * With `factors`, the session must also have been made with them, as the
 * `sessionFactors()` plugin recorded. A session cannot gain a factor
 * (verifying a code while signed in makes no new session), so a user who
 * signed in another way meets the challenge by signing in again with them.
 *
 * ```ts
 * stepUp: sessionStepUp(auth, { maxAge: "10m", challenge: "/security/step-up" }),
 * stepUp: sessionStepUp(auth, { maxAge: "10m", challenge: (req) => `/sign-in?return=${encodeURIComponent(req.originalUrl)}` }),
 * stepUp: sessionStepUp(auth, { maxAge: "10m", factors: [["password", "totp"], "passkey"], challenge }),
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
  const given = options.challenge;
  if (
    typeof given !== "function" &&
    (typeof given !== "string" || given.trim() === "")
  ) {
    throw new ConfigError(
      `${where}: challenge is required: the URL where the operator signs in again, or a function answering it`,
    );
  }
  const challenge =
    typeof given === "string" ? () => given : (req: BunRequest) => given(req);
  const { allowImpersonation = false } = options;
  if (typeof allowImpersonation !== "boolean") {
    throw new ConfigError(`${where}: allowImpersonation must be a boolean`, {
      allowImpersonation,
    });
  }
  const factors = factorsOption(auth, options.factors, where);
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
      if (Date.now() - created > maxAge) return false;
      if (factors === undefined) return true;
      const recorded = recordedFactors(session);
      if (recorded === null) return false;
      return factors.some((entry) => entry.every((f) => recorded.has(f)));
    },
    challenge: (req) => challenge(req),
  };
}

/**
 * `factors`, checked: each entry as the factors it needs together, or
 * `undefined` when none are asked. Refuses an empty list or entry, a value
 * that is not a factor, and an instance without the `sessionFactors()` plugin.
 */
function factorsOption(
  auth: AuthInstance,
  factors: SessionStepUpOptions["factors"],
  where: string,
): (readonly AuthFactor[])[] | undefined {
  if (factors === undefined) return undefined;
  if (!Array.isArray(factors) || factors.length === 0) {
    throw new ConfigError(
      `${where}: factors must be a non-empty array of factors, or of arrays of factors that are needed together`,
      { factors },
    );
  }
  const entries = factors.map((entry: unknown) => {
    const group = Array.isArray(entry) ? (entry as unknown[]) : [entry];
    if (group.length === 0 || !group.every(isAuthFactor)) {
      throw new ConfigError(
        `${where}: factors has ${JSON.stringify(entry)}; each entry is one of ${AUTH_FACTORS.join(", ")}, or a non-empty array of them`,
        { factors },
      );
    }
    return group;
  });
  const plugins = (auth.options as { plugins?: unknown }).plugins;
  const installed =
    Array.isArray(plugins) &&
    plugins.some(
      (plugin: unknown) =>
        (plugin as { id?: unknown } | null)?.id === SESSION_FACTORS_PLUGIN_ID,
    );
  if (!installed) {
    throw new ConfigError(
      `${where}: factors needs the sessionFactors() plugin in the better-auth instance's plugins (from @kingsleyweb/bun-auth/security): better-auth records no factors on a session itself`,
    );
  }
  return entries;
}
