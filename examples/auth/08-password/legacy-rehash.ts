/**
 * Passwords on `Bun.password`: `bunPassword` hashes new passwords with
 * argon2id, still signs in a user better-auth hashed with its own scrypt, and
 * moves that user over at their next sign-in.
 *
 * ```bash
 * bun 08-password/legacy-rehash.ts
 * ```
 *
 * - Verifying reads the stored hash's format: argon2 and bcrypt go to
 *   `Bun.password.verify`, anything else to better-auth's own scrypt check.
 *   `Bun.password.verify` alone throws on better-auth's `salt:hash` form, so
 *   without the fallback every existing user would be locked out.
 * - `onLegacyHash` runs only after a legacy hash matched; `rehash()` stores
 *   the password again on `Bun.password`.
 */
import type { LegacyHashEvent } from "@kingsleyweb/bun-auth/password";
import { bunPassword, isBunPasswordHash } from "@kingsleyweb/bun-auth/password";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { jsonPost, ORIGIN, PASSWORD, sharedOptions } from "../shared/auth";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("bunPassword: Bun.password, and a legacy hash re-hashed");

/** One memory database, shared by the app before and after the switch. */
const db: Record<string, Record<string, unknown>[]> = {
  user: [],
  session: [],
  account: [],
  verification: [],
};

/** The stored password hash of the credential account for `email`. */
function storedHash(email: string): string {
  const user = db.user.find((row) => row.email === email)!;
  const account = db.account.find(
    (row) => row.userId === user.id && row.providerId === "credential",
  )!;
  return String(account.password);
}

/** Signs in through `auth`'s handler and answers the status. */
async function signIn(
  auth: { handler: (request: Request) => Promise<Response> },
  email: string,
  password: string,
): Promise<number> {
  const response = await auth.handler(
    new Request(
      `${ORIGIN}/api/auth/sign-in/email`,
      jsonPost({ email, password }),
    ),
  );
  return response.status;
}

/* -------------------------------------------------------------------- */
step("before: better-auth's own scrypt");
const before = betterAuth(sharedOptions(memoryAdapter(db)));
await before.handler(
  new Request(
    `${ORIGIN}/api/auth/sign-up/email`,
    jsonPost({ email: "old@example.test", password: PASSWORD, name: "Old" }),
  ),
);
const legacy = storedHash("old@example.test");
show("stored hash", `${legacy.slice(0, 20)}…`);
check("a scrypt salt:hash, not Bun.password's", !isBunPasswordHash(legacy));
await checkRejects("Bun.password.verify alone cannot read it", () =>
  Bun.password.verify(PASSWORD, legacy),
);

/* -------------------------------------------------------------------- */
step("after: bunPassword, with the legacy user moved over at sign-in");
const events: LegacyHashEvent[] = [];
const after = betterAuth({
  ...sharedOptions(memoryAdapter(db)),
  emailAndPassword: {
    enabled: true,
    password: bunPassword({
      onLegacyHash: async (event) => {
        events.push(event);
        await event.rehash();
      },
    }),
  },
});

checkEqual(
  "a wrong password is refused",
  await signIn(after, "old@example.test", "not the password"),
  401,
);
checkEqual("onLegacyHash not called for it", events.length, 0);

checkEqual(
  "the legacy user signs in",
  await signIn(after, "old@example.test", PASSWORD),
  200,
);
checkEqual("onLegacyHash called once", events.length, 1);
check("it names the user", typeof events[0]?.userId === "string", events[0]);
const moved = storedHash("old@example.test");
show("stored hash now", `${moved.slice(0, 20)}…`);
check("re-hashed on Bun.password", moved.startsWith("$argon2id$"), moved);

checkEqual(
  "and signs in again on it",
  await signIn(after, "old@example.test", PASSWORD),
  200,
);
checkEqual("with no legacy event this time", events.length, 1);

/* -------------------------------------------------------------------- */
step("a new user is hashed on Bun.password from the start");
await after.handler(
  new Request(
    `${ORIGIN}/api/auth/sign-up/email`,
    jsonPost({ email: "new@example.test", password: PASSWORD, name: "New" }),
  ),
);
check(
  "argon2id",
  storedHash("new@example.test").startsWith("$argon2id$"),
  storedHash("new@example.test"),
);

summary();
