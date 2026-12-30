/**
 * `sessionFactors()`: a better-auth plugin, added
 * to the app's own `plugins`, that records on each new session the factors
 * the request creating it proved, as the session field `authFactors`.
 * better-auth 1.7 records none itself (E17), so `sessionStepUp`'s `factors`
 * reads this field and refuses without the plugin.
 *
 * The value comes from the endpoint that creates the session (better-auth's
 * `ctx.path`), measured flow by flow on 1.7.8 and 1.7.27 (E18):
 *
 * | Endpoint | Factors |
 * |---|---|
 * | `/sign-in/email`, `/sign-in/username`, `/sign-in/phone-number`, `/sign-up/email`, `/change-password` | `password` |
 * | `/two-factor/verify-totp`, `-otp`, `-backup-code`, finishing a sign-in | `password` and that factor |
 * | the same, while signed in (the session that turns two-factor on) | that factor |
 * | `/passkey/verify-authentication` | `passkey` |
 * | `/callback/:id` (social providers and generic OAuth's), `/sign-in/social` with an ID token | `social` |
 * | `/magic-link/verify` | `magic-link` |
 * | `/sign-in/email-otp`, `/email-otp/verify-email` | `email-otp` |
 * | `/phone-number/verify` | `phone-otp` |
 *
 * Any other session records none, so a step-up asking for factors fails:
 * verify-email's automatic sign-in, anonymous sign-in, admin impersonation,
 * a passkey registration that makes a session, two-factor's disable, and
 * `createSession` called outside a request. A session made by rotating
 * another (two-factor's enable and disable) never keeps the old one's
 * factors: its `createdAt` is new, so they would look recent.
 *
 * The field is not input (`input: false`): a client cannot set it at sign-in
 * or through `/update-session`, nor can `auth.api.updateSession` (E18).
 */
import { isArray, parseJson } from "@bunnery/common/lib/utils/native";
import type {
  BetterAuthPlugin,
  GenericEndpointContext,
} from "@better-auth/core";

/** The id `sessionStepUp` looks for in `auth.options.plugins`. */
export const SESSION_FACTORS_PLUGIN_ID = "bun-auth-session-factors";

/** The session field the factors are recorded in. */
export const AUTH_FACTORS_FIELD = "authFactors";

/** Every factor a session can record, in the order they are reported. */
export const AUTH_FACTORS = [
  "password",
  "totp",
  "otp",
  "backup-code",
  "passkey",
  "social",
  "magic-link",
  "email-otp",
  "phone-otp",
] as const;

/**
 * What a sign-in proved: `password`; a two-factor code (`totp`, `otp`, a
 * `backup-code`); a `passkey`; a `social` or OAuth provider's sign-in; a
 * `magic-link`; an `email-otp`; an SMS code (`phone-otp`).
 */
export type AuthFactor = (typeof AUTH_FACTORS)[number];

const KNOWN: ReadonlySet<string> = new Set(AUTH_FACTORS);

/** Whether `value` is an {@link AuthFactor}. */
export function isAuthFactor(value: unknown): value is AuthFactor {
  return typeof value === "string" && KNOWN.has(value);
}

/** Options for {@link sessionFactors}. */
export interface SessionFactorsOptions {
  /**
   * The factors for a session the built-in table does not know (a custom
   * sign-in endpoint, say), from the better-auth endpoint context that is
   * creating it. Asked first, for every session made inside a request;
   * `undefined` falls back to the built-in table, and an array (empty
   * included) is recorded as it is. A value that is not an
   * {@link AuthFactor} fails the sign-in with a `TypeError`.
   */
  readonly resolve?: (
    ctx: GenericEndpointContext,
  ) => readonly AuthFactor[] | undefined;
}

const TWO_FACTOR: Readonly<Record<string, AuthFactor>> = {
  "/two-factor/verify-totp": "totp",
  "/two-factor/verify-otp": "otp",
  "/two-factor/verify-backup-code": "backup-code",
};

const BY_PATH: Readonly<Record<string, readonly AuthFactor[]>> = {
  "/sign-in/email": ["password"],
  "/sign-in/username": ["password"],
  "/sign-in/phone-number": ["password"],
  "/sign-up/email": ["password"],
  "/change-password": ["password"],
  "/passkey/verify-authentication": ["passkey"],
  "/sign-in/social": ["social"],
  "/magic-link/verify": ["magic-link"],
  "/sign-in/email-otp": ["email-otp"],
  "/email-otp/verify-email": ["email-otp"],
  "/phone-number/verify": ["phone-otp"],
};

/** The built-in table: the factors the endpoint at `ctx.path` proves. */
function builtIn(ctx: GenericEndpointContext): readonly AuthFactor[] {
  const path = ctx.path;
  if (typeof path !== "string") return [];
  const second = TWO_FACTOR[path];
  if (second !== undefined) {
    // Finishing a sign-in, two-factor's cookie stands for a password sign-in
    // (only `/sign-in/email`, `/username` and `/phone-number` start one, in
    // 1.7.8 to 1.7.27); signed in, it is the session turning two-factor on.
    return ctx.context.session ? [second] : ["password", second];
  }
  const known = BY_PATH[path];
  if (known !== undefined) return known;
  if (path.startsWith("/callback/")) return ["social"];
  return [];
}

/** The factors to record for a session made by `ctx` (none outside a request). */
export function factorsFor(
  ctx: GenericEndpointContext | null,
  resolve: SessionFactorsOptions["resolve"],
): AuthFactor[] {
  if (ctx === null || ctx === undefined) return [];
  const custom = resolve?.(ctx);
  return readFactorList(custom ?? builtIn(ctx));
}

/**
 * The factors a `resolve` answered (or the built-in reading), in
 * {@link AUTH_FACTORS}'s order; a `TypeError` naming what is wrong when it is
 * not a list of factors.
 */
function readFactorList(answer: unknown): AuthFactor[] {
  if (!isArray(answer)) {
    throw new TypeError(
      `sessionFactors(): resolve must answer an array of factors or undefined, got ${typeof answer}`,
    );
  }
  const factors = answer;
  const unknown = factors.find((factor) => !isAuthFactor(factor));
  if (unknown !== undefined) {
    throw new TypeError(
      `sessionFactors(): ${JSON.stringify(unknown)} is not a factor (${AUTH_FACTORS.join(", ")})`,
    );
  }
  return AUTH_FACTORS.filter((factor) => factors.includes(factor));
}

/**
 * The factors recorded on a session: its `authFactors` as the adapter
 * returns it (an array, or JSON text from a store that keeps it so), or
 * `null` when it has none.
 */
export function recordedFactors<TSession>(
  session: TSession,
): ReadonlySet<AuthFactor> | null {
  return typeof session === "object" &&
    session !== null &&
    AUTH_FACTORS_FIELD in session
    ? readFactorSet(session[AUTH_FACTORS_FIELD])
    : null;
}

/** {@link recordedFactors}' reading of the field's value. */
function readFactorSet(value: unknown): ReadonlySet<AuthFactor> | null {
  let list = value;
  if (typeof list === "string") {
    try {
      list = parseJson(list);
    } catch {
      return null;
    }
  }
  if (!isArray(list)) return null;
  return new Set(list.filter(isAuthFactor));
}

/**
 * A better-auth plugin recording, on each new session, the factors the
 * request creating it proved, in the session field `authFactors` (a string
 * array; one added column, which @bunnery/auth's `./sql` `syncSchema` adds).
 * `sessionStepUp(auth, { factors })` needs it in the app's `plugins`.
 *
 * ```ts
 * const auth = betterAuth({ ..., plugins: [twoFactor(), sessionFactors()] });
 * ```
 */
export function sessionFactors(options: SessionFactorsOptions = {}) {
  const { resolve } = options;
  if (resolve !== undefined && typeof resolve !== "function") {
    throw new TypeError("sessionFactors(): resolve must be a function");
  }
  return {
    id: SESSION_FACTORS_PLUGIN_ID,
    init() {
      return {
        options: {
          databaseHooks: {
            session: {
              create: {
                before(
                  _session: object,
                  ctx: GenericEndpointContext | null,
                ): Promise<{
                  /** The session's fields to write: its factors. */
                  data: { [AUTH_FACTORS_FIELD]: AuthFactor[] };
                }> {
                  // Always written, so a rotated session never keeps the
                  // factors its predecessor carried over. A bad `resolve`
                  // answer rejects, failing the sign-in.
                  return Promise.resolve().then(() => ({
                    data: { [AUTH_FACTORS_FIELD]: factorsFor(ctx, resolve) },
                  }));
                },
              },
            },
          },
        },
      };
    },
    schema: {
      session: {
        fields: {
          authFactors: {
            type: "string[]",
            input: false,
            required: false,
          },
        },
      },
    },
  } as const satisfies BetterAuthPlugin;
}
