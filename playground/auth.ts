/**
 * The playground's sign-in and authorization, on better-auth through bun-auth
 * (plan PR-A9). The playground is closed by default: the jobs API, the jobs
 * UI and the docs viewers answer only a signed-in operator, decided by role
 * through `./authorize`.
 *
 * - better-auth is mounted at `/api/auth` (`mountAuth`), on `bunSqlAdapter`
 *   over an in-memory SQLite database, its tables created on the first query
 *   (`syncSchema: true`): nothing on disk, so the `memory` driver's promise
 *   holds, and a restart starts over. Passwords are hashed on `Bun.password`
 *   (`bunPassword()`).
 * - Two operators are seeded and printed in the start-up banner: `admin`
 *   (every action, opt-ins included) and `viewer` (read-only: every action
 *   bun-jobs counts neither a mutation nor an opt-in, so the jobs UI shows
 *   its screens and no button that writes).
 * - Both sign in with a password and a TOTP code: better-auth's `twoFactor`
 *   plugin, enabled for each at the seed. Their `otpauth://` URIs are in the
 *   banner, for an authenticator app; a restart makes new ones.
 * - They are the security demo's operators too (`security.ts`): `authOperator`
 *   is its `authenticate`, and `sessionStepUp` its step-up, so a guarded
 *   change needs a session signed in with a password and a code within
 *   {@link STEP_UP_MAX_AGE}. bun-auth's `sessionFactors()` records on each
 *   session the factors that made it, which `sessionStepUp`'s `factors`
 *   checks.
 * - Internal operators, never printed, with random passwords made in this
 *   process and not stored, so no browser can sign in as one; TOTP is on for
 *   them too, its secret kept in the process, so their sessions carry both
 *   factors as an operator's do. Their session cookies stay in the process
 *   (`internalHeaders()`): the summon board's own read of
 *   `GET /jobs-api/summon` over loopback (a `viewer`), and the security
 *   demo's seed, which publishes as one and approves as another.
 */
import type { JobsApiAction } from "@kingsleyweb/bun-jobs";
import { DEFAULT_CLIENT_IP_HEADER, mountAuth } from "@kingsleyweb/bun-auth";
import {
  authorizeJobsApi,
  authorizeUi,
  roleRules,
} from "@kingsleyweb/bun-auth/authorize";
import { bunPassword } from "@kingsleyweb/bun-auth/password";
import { sessionFactors } from "@kingsleyweb/bun-auth/security";
import { bunSqlAdapter } from "@kingsleyweb/bun-auth/sql";
import type { BunHttpAdapter, Duration } from "@kingsleyweb/bun-common";
import {
  JOBS_API_ACTIONS,
  JOBS_API_MUTATIONS,
  JOBS_API_OPT_IN_ACTIONS,
} from "@kingsleyweb/bun-jobs";
import { betterAuth } from "better-auth";
import { admin, twoFactor } from "better-auth/plugins";
import { totpCode } from "./totp";

/** Where better-auth answers on the playground's adapter. */
export const AUTH_BASE = "/api/auth";

/** The seeded operators' password; a playground on 127.0.0.1 only. */
export const OPERATOR_PASSWORD = "playground-password";

/** The operators seeded at start, by role. */
export const OPERATORS = [
  { email: "admin@playground.test", name: "Ada Admin", role: "admin" },
  { email: "viewer@playground.test", name: "Vic Viewer", role: "viewer" },
] as const;

/** The internal operators, by what each is for; never printed with a password. */
export const INTERNAL_OPERATORS = {
  /** The summon board's loopback read of the jobs API: a `viewer`. */
  "summon-board": "summon-board@playground.internal",
  /** The security demo's seed: publishes its policies (an owner there). */
  "security-seed": "security-seed@playground.internal",
  /** The security demo's second pair of eyes: approves the seed's changes (an owner there). */
  "security-reviewer": "security-reviewer@playground.internal",
} as const;

/** Which internal operator, by what it is for. */
export type InternalOperator = keyof typeof INTERNAL_OPERATORS;

/** The internal operator the summon board reads as. */
export const INTERNAL_OPERATOR = INTERNAL_OPERATORS["summon-board"];

/**
 * How recent a session the security demo's guarded changes need
 * (`sessionStepUp`'s `maxAge`): older, the UI opens the sign-in page in a
 * popup for the password and a TOTP code again.
 */
export const STEP_UP_MAX_AGE: Duration = "5m";

/** The issuer the operators' authenticator apps show. */
export const TOTP_ISSUER = "bun-node playground";

/**
 * The viewer's actions: bun-jobs' own read-only set, every action that is
 * neither a mutation (`JOBS_API_MUTATIONS`, what `readOnly` removes) nor
 * opt-in (`JOBS_API_OPT_IN_ACTIONS`, which leaves out `providers.read`, the
 * one opt-in read: it discloses infrastructure).
 */
export const VIEWER_ACTIONS: readonly JobsApiAction[] = JOBS_API_ACTIONS.filter(
  (action) =>
    !JOBS_API_MUTATIONS.has(action) && !JOBS_API_OPT_IN_ACTIONS.has(action),
);

/** Who may do what in the jobs API, the jobs UI and the docs viewers. */
export const JOBS_RULES = roleRules<JobsApiAction>({
  admin: ["*"],
  viewer: [...VIEWER_ACTIONS],
});

/** What {@link createPlaygroundAuth} needs. */
export interface PlaygroundAuthOptions {
  /** The origin the playground serves on, which better-auth trusts. */
  readonly origin: string;
}

/** Re-signs the internal operator in this long before its session ends. */
const RENEW_BEFORE_MS = 60 * 60 * 1000;

/** An internal operator signs in again once its session is this old (ms): well inside {@link STEP_UP_MAX_AGE}. */
const INTERNAL_FRESH_MS = 60 * 1000;

/** Builds the playground's better-auth instance, on an in-memory SQLite database. */
export function createPlaygroundAuth(options: PlaygroundAuthOptions) {
  const database = bunSqlAdapter({ url: ":memory:", syncSchema: true });
  const auth = betterAuth({
    baseURL: options.origin,
    basePath: AUTH_BASE,
    // A fixed secret is fine for a playground on 127.0.0.1; an app reads its own.
    secret: "playground-only-secret-change-me-0123456789",
    database,
    emailAndPassword: { enabled: true, password: bunPassword() },
    // sessionFactors(): each session records the factors that made it
    // (`password`, then `totp`), for the security demo's step-up.
    plugins: [admin(), twoFactor({ issuer: TOTP_ISSUER }), sessionFactors()],
    logger: { level: "error" },
    // bun-auth's recommendations (its README, "The recommended configuration").
    onAPIError: { throw: true },
    advanced: { ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] } },
  });

  /** The internal operators' password: random, in this process only. */
  const internalPassword = `${crypto.randomUUID()}${crypto.randomUUID()}`;
  /** Each internal operator's session cookie, when it was made and when it ends, once signed in. */
  const internal = new Map<
    InternalOperator,
    { cookie: string; signedInAt: number; expiresAt: number }
  >();
  /** The users' ids by e-mail address, once seeded. */
  const ids = new Map<string, string>();
  /** The seeded operators' `otpauth://` URIs by e-mail address. */
  const totpUris = new Map<string, string>();
  /** The internal operators' `otpauth://` URIs, never printed. */
  const internalTotpUris = new Map<InternalOperator, string>();

  /** Signs `email` up with `password` if it is new, and gives it `role`; answers its id. */
  async function ensureUser(
    email: string,
    name: string,
    password: string,
    role: string,
  ): Promise<string> {
    const context = await auth.$context;
    const existing = await context.internalAdapter.findUserByEmail(email);
    const id =
      existing?.user.id ??
      (await auth.api.signUpEmail({ body: { email, password, name } })).user.id;
    await context.internalAdapter.updateUser(id, { role });
    ids.set(email, id);
    return id;
  }

  /** The `Cookie` header that carries `response`'s cookies back. */
  function cookieOf(response: Response): string {
    return response.headers
      .getSetCookie()
      .map((line) => line.split(";")[0])
      .join("; ");
  }

  /**
   * Turns on TOTP for `email` (signed in with `password`, before its
   * second factor is on): better-auth's enable, then a first code verified,
   * as a person's first scan would. Answers its `otpauth://` URI.
   */
  async function enableTotp(email: string, password: string): Promise<string> {
    const signedIn = await auth.api.signInEmail({
      body: { email, password },
      asResponse: true,
    });
    const headers = new Headers({ cookie: cookieOf(signedIn) });
    const enabled = await auth.api.enableTwoFactor({
      body: { password },
      headers,
    });
    if (enabled.method !== "totp") {
      throw new Error(`two-factor for ${email} is not TOTP`);
    }
    await auth.api.verifyTOTP({
      body: { code: totpCode(enabled.totpURI) },
      headers,
    });
    return enabled.totpURI;
  }

  return {
    auth,
    /** The jobs API's `authorize`: 401 signed out, 403 without the action. */
    jobsApiAuthorize: authorizeJobsApi(auth, JOBS_RULES),
    /** The jobs UI's and the docs viewers' `authorize`: 401 signed out, 403 for a user no rule names. */
    uiAuthorize: authorizeUi(auth, JOBS_RULES),
    /**
     * Signs every operator, and the internal ones, up once, gives each its
     * role, and turns TOTP on for each (the internal ones' secrets stay in
     * this process).
     */
    async seed(): Promise<void> {
      /** Signs up an internal operator and turns its TOTP on, once. */
      const internalUser = async (
        who: InternalOperator,
        name: string,
        role: string,
      ) => {
        await ensureUser(INTERNAL_OPERATORS[who], name, internalPassword, role);
        if (!internalTotpUris.has(who)) {
          internalTotpUris.set(
            who,
            await enableTotp(INTERNAL_OPERATORS[who], internalPassword),
          );
        }
      };
      for (const operator of OPERATORS) {
        await ensureUser(
          operator.email,
          operator.name,
          OPERATOR_PASSWORD,
          operator.role,
        );
        if (!totpUris.has(operator.email)) {
          totpUris.set(
            operator.email,
            await enableTotp(operator.email, OPERATOR_PASSWORD),
          );
        }
      }
      await internalUser("summon-board", "Summon board", "viewer");
      await internalUser("security-seed", "Security seed", "user");
      await internalUser("security-reviewer", "Reviewer", "user");
    },
    /** A seeded user's id by e-mail address (an operator's or an internal one's); throws before the seed. */
    userId(email: string): string {
      const id = ids.get(email);
      if (id === undefined) throw new Error(`${email} is not seeded`);
      return id;
    },
    /** A seeded operator's `otpauth://` URI, for an authenticator app; throws before the seed. */
    totpUri(email: string): string {
      const uri = totpUris.get(email);
      if (uri === undefined) throw new Error(`${email} has no TOTP`);
      return uri;
    },
    /**
     * The headers an internal call carries as `who` (default the summon
     * board): its session cookie, signed in server-side, and renewed before
     * it ends and once it is {@link INTERNAL_FRESH_MS} old, so the security
     * seed's guarded changes always pass `sessionStepUp`. Nothing a browser
     * can obtain.
     */
    async internalHeaders(
      who: InternalOperator = "summon-board",
    ): Promise<Record<string, string>> {
      let held = internal.get(who);
      if (
        held === undefined ||
        held.expiresAt - Date.now() < RENEW_BEFORE_MS ||
        Date.now() - held.signedInAt > INTERNAL_FRESH_MS
      ) {
        // A password, then the code, as an operator signs in.
        const half = await auth.api.signInEmail({
          body: { email: INTERNAL_OPERATORS[who], password: internalPassword },
          asResponse: true,
        });
        const uri = internalTotpUris.get(who);
        if (uri === undefined) throw new Error(`${who} is not seeded`);
        const answer = await auth.api.verifyTOTP({
          body: { code: totpCode(uri) },
          headers: new Headers({ cookie: cookieOf(half) }),
          asResponse: true,
        });
        const cookie = cookieOf(answer);
        const found = await auth.api.getSession({
          headers: new Headers({ cookie }),
        });
        if (found === null) {
          throw new Error(`the internal operator ${who} cannot sign in`);
        }
        held = {
          cookie,
          signedInAt: found.session.createdAt.getTime(),
          expiresAt: found.session.expiresAt.getTime(),
        };
        internal.set(who, held);
      }
      return { cookie: held.cookie };
    },
    /**
     * Mounts better-auth's routes at {@link AUTH_BASE} on `app`, with the
     * client's address in the header better-auth reads (the step-up
     * handler, `security.ts`, uses the same one).
     */
    mount(app: BunHttpAdapter): void {
      mountAuth(app, auth, {
        basePath: AUTH_BASE,
        clientIpHeader: DEFAULT_CLIENT_IP_HEADER,
      });
    },
    /** Closes the database. */
    async stop(): Promise<void> {
      await database.close();
    },
  };
}

/** The playground's auth, as {@link createPlaygroundAuth} builds it. */
export type PlaygroundAuth = ReturnType<typeof createPlaygroundAuth>;
