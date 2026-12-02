/**
 * Fixtures for `./security`'s tests: a real `betterAuth()` on the memory
 * adapter whose tables the test can read and change (to age a session), and
 * a sign-up on a bun-common adapter.
 */
import type { BunHttpAdapter } from "@kingsleyweb/bun-common";
import type { BetterAuthOptions, BetterAuthPlugin } from "better-auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { DEFAULT_CLIENT_IP_HEADER } from "../../lib";
import { cookieOf, jsonPost, nextEmail, ORIGIN, PASSWORD } from "../helpers";

/** The memory adapter's tables, by model. */
export type Tables = Record<string, Record<string, unknown>[]>;

/** A better-auth instance on a fresh memory database, with `db` its tables. */
export function makeAuthWithDb(
  options: {
    /** Plugins to add (e.g. `twoFactor()`). */
    plugins?: BetterAuthPlugin[];
    /** Rate-limit settings; default off. */
    rateLimit?: BetterAuthOptions["rateLimit"];
    /** E-mail and password settings merged over `{ enabled: true }` (e.g. `sendResetPassword`). */
    emailAndPassword?: Partial<
      NonNullable<BetterAuthOptions["emailAndPassword"]>
    >;
  } = {},
) {
  const db: Tables = {
    user: [],
    session: [],
    account: [],
    verification: [],
    rateLimit: [],
    twoFactor: [],
  };
  const auth = betterAuth({
    baseURL: ORIGIN,
    secret: "x".repeat(40),
    database: memoryAdapter(db),
    emailAndPassword: { ...options.emailAndPassword, enabled: true },
    logger: { disabled: true },
    rateLimit: options.rateLimit ?? { enabled: false },
    onAPIError: { throw: true },
    advanced: { ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] } },
    plugins: options.plugins ?? [],
  });
  return { auth, db };
}

/** A user signed up through `app`: their id, e-mail address and session cookie. */
export async function signUp(
  app: BunHttpAdapter,
  name = "Ada",
): Promise<{ id: string; email: string; cookie: string }> {
  const email = nextEmail();
  const response = await app.fetch(
    "/api/auth/sign-up/email",
    jsonPost({ email, password: PASSWORD, name }),
  );
  if (response.status !== 200) {
    throw new Error(
      `sign-up failed: ${response.status} ${await response.text()}`,
    );
  }
  const body = (await response.json()) as { user: { id: string } };
  return { id: body.user.id, email, cookie: cookieOf(response) };
}

/** Moves every session's `createdAt` back by `ms`, as if it were made that long ago. */
export function ageSessions(db: Tables, ms: number): void {
  for (const session of db.session ?? []) {
    const created = session.createdAt;
    const at = created instanceof Date ? created.getTime() : Date.now();
    session.createdAt = new Date(at - ms);
  }
}
