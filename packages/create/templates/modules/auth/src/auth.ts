import type { BunHttpAdapter } from "@bunnery/common";
import type { Database } from "./db";
import {
  DEFAULT_CLIENT_IP_HEADER,
  getAuthSession,
  mountAuth,
  requireSession,
} from "@bunnery/auth";
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { validate } from "@bunnery/common";
import { betterAuth } from "better-auth";
import { z } from "zod";
import { env } from "./env";
import { passwordHashing } from "./passwords";

/** Where better-auth answers: `/api/auth/sign-up/email`, `/api/auth/sign-in/email`, `/api/auth/sign-out`, … */
export const AUTH_PATH = "/api/auth";

/**
 * better-auth, set up for this app: e-mail and password sign-in, the
 * passwords hashed with `Bun.password` (argon2id, `src/passwords.ts`), and the users, sessions
 * and accounts kept in the app's database, whose tables are created and
 * kept in step on start.
 */
export function createAuth(db: Database) {
  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    basePath: AUTH_PATH,
    database: bunSqlAdapter({ sql: db.sql, syncSchema: true }),
    emailAndPassword: { enabled: true, password: passwordHashing() },
    // An internal error (the database down) reaches the app's error
    // handlers, instead of an empty 500 printed to the console.
    onAPIError: { throw: true },
    // The client's address is the one @bunnery/common resolved (TRUST_PROXY),
    // never an X-Forwarded-For header any client can send.
    advanced: { ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] } },
    // bunnery:auth-options
  });
}

/** The app's better-auth instance, typed from its options. */
export type Auth = ReturnType<typeof createAuth>;

/** Who is signed in, as `GET /me` answers it. */
const Me = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
});

/** A refusal of `requireSession()`, as Problem Details. */
const SessionProblem = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number(),
  code: z.string(),
  detail: z.string().optional(),
});

/**
 * Puts better-auth on the app under {@link AUTH_PATH}, and `GET /me`, which
 * answers who is signed in, or `401` without a session.
 */
export function installAuth(app: BunHttpAdapter, auth: Auth): void {
  mountAuth(app, auth, { basePath: AUTH_PATH });

  app.get(
    "/me",
    requireSession(auth),
    validate({}, { responses: { 200: Me, 401: SessionProblem } }),
    (req, res) => {
      // requireSession() answered 401 already when there is no session.
      const { user } = getAuthSession<Auth>(req)!;
      res.json({ id: user.id, email: user.email, name: user.name });
    },
  );
}
