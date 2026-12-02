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
 * - One internal operator, for the summon board's own read of
 *   `GET /jobs-api/summon` over loopback: a `viewer` whose password is random,
 *   made in this process and never printed or stored, so no browser can sign
 *   in as it. Its session cookie stays in the process (`internalHeaders()`).
 *
 * Still to come: `./security` (PR-A4) making these the security demo's
 * operators, with TOTP for step-up.
 */
import type { JobsApiAction } from "@kingsleyweb/bun-jobs";
import { DEFAULT_CLIENT_IP_HEADER, mountAuth } from "@kingsleyweb/bun-auth";
import {
  authorizeJobsApi,
  authorizeUi,
  roleRules,
} from "@kingsleyweb/bun-auth/authorize";
import { bunPassword } from "@kingsleyweb/bun-auth/password";
import { bunSqlAdapter } from "@kingsleyweb/bun-auth/sql";
import type { BunHttpAdapter } from "@kingsleyweb/bun-common";
import {
  JOBS_API_ACTIONS,
  JOBS_API_MUTATIONS,
  JOBS_API_OPT_IN_ACTIONS,
} from "@kingsleyweb/bun-jobs";
import { betterAuth } from "better-auth";
import { admin } from "better-auth/plugins";

/** Where better-auth answers on the playground's adapter. */
export const AUTH_BASE = "/api/auth";

/** The seeded operators' password; a playground on 127.0.0.1 only. */
export const OPERATOR_PASSWORD = "playground-password";

/** The operators seeded at start, by role. */
export const OPERATORS = [
  { email: "admin@playground.test", name: "Ada Admin", role: "admin" },
  { email: "viewer@playground.test", name: "Vic Viewer", role: "viewer" },
] as const;

/** The internal operator the summon board reads as; never printed with a password. */
export const INTERNAL_OPERATOR = "summon-board@playground.internal";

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
    plugins: [admin()],
    logger: { level: "error" },
    // bun-auth's recommendations (its README, "The recommended configuration").
    onAPIError: { throw: true },
    advanced: { ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] } },
  });

  /** The internal operator's password: random, in this process only. */
  const internalPassword = `${crypto.randomUUID()}${crypto.randomUUID()}`;
  /** The internal operator's session cookie and when it ends, once signed in. */
  let internal: { cookie: string; expiresAt: number } | undefined;

  /** Signs `email` up with `password` if it is new, and gives it `role`. */
  async function ensureUser(
    email: string,
    name: string,
    password: string,
    role: string,
  ): Promise<void> {
    const context = await auth.$context;
    const existing = await context.internalAdapter.findUserByEmail(email);
    const id =
      existing?.user.id ??
      (await auth.api.signUpEmail({ body: { email, password, name } })).user.id;
    await context.internalAdapter.updateUser(id, { role });
  }

  return {
    auth,
    /** The jobs API's `authorize`: 401 signed out, 403 without the action. */
    jobsApiAuthorize: authorizeJobsApi(auth, JOBS_RULES),
    /** The jobs UI's and the docs viewers' `authorize`: 401 signed out, 403 for a user no rule names. */
    uiAuthorize: authorizeUi(auth, JOBS_RULES),
    /** Signs every operator, and the internal one, up once, and gives each its role. */
    async seed(): Promise<void> {
      for (const operator of OPERATORS) {
        await ensureUser(
          operator.email,
          operator.name,
          OPERATOR_PASSWORD,
          operator.role,
        );
      }
      await ensureUser(
        INTERNAL_OPERATOR,
        "Summon board",
        internalPassword,
        "viewer",
      );
    },
    /**
     * The headers the summon board's loopback read carries: the internal
     * operator's session cookie, signed in server-side and renewed before it
     * ends. Nothing a browser can obtain.
     */
    async internalHeaders(): Promise<Record<string, string>> {
      if (
        internal === undefined ||
        internal.expiresAt - Date.now() < RENEW_BEFORE_MS
      ) {
        const answer = await auth.api.signInEmail({
          body: { email: INTERNAL_OPERATOR, password: internalPassword },
          asResponse: true,
        });
        const cookie = answer.headers
          .getSetCookie()
          .map((line) => line.split(";")[0])
          .join("; ");
        const found = await auth.api.getSession({
          headers: new Headers({ cookie }),
        });
        if (found === null) {
          throw new Error(
            "the summon board's internal operator cannot sign in",
          );
        }
        internal = { cookie, expiresAt: found.session.expiresAt.getTime() };
      }
      return { cookie: internal.cookie };
    },
    /** Mounts better-auth's routes at {@link AUTH_BASE} on `app`. */
    mount(app: BunHttpAdapter): void {
      mountAuth(app, auth, { basePath: AUTH_BASE });
    },
    /** Closes the database. */
    async stop(): Promise<void> {
      await database.close();
    },
  };
}

/** The playground's auth, as {@link createPlaygroundAuth} builds it. */
export type PlaygroundAuth = ReturnType<typeof createPlaygroundAuth>;
