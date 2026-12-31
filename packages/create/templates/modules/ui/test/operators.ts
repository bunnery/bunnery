import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { createApp } from "../src/app";
import { env } from "../src/env";
import { closeApp } from "../src/lifecycle";

/** An app as `createApp()` makes it. */
export type App = Awaited<ReturnType<typeof createApp>>;

/** What better-auth answers a sign-up with: the user it made. */
const SignedUp = z.object({ user: z.object({ id: z.string() }) });

/** A signed-in user: their id, and the cookie their requests carry. */
export interface SignedIn {
  /** Their better-auth user id. */
  readonly id: string;
  /** The session cookie, as a `cookie` header. */
  readonly cookie: string;
}

/** Signs a new user up on `app`, which signs them in. */
export async function signUp(app: App, email: string): Promise<SignedIn> {
  const response = await app.fetch("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email,
      password: "correct horse battery staple",
      name: email.split("@")[0],
    }),
    remoteAddress: "192.0.2.10",
  });
  if (response.status !== 200)
    throw new Error(`sign-up answered ${response.status}`);
  const { user } = SignedUp.parse(await response.json());
  const cookie = response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
  return { id: user.id, cookie };
}

/**
 * Runs `check` on an app whose `SECURITY_OWNERS` is the user `ada@example.com`,
 * the way a person sets it up: sign up, put the id in the setting, start
 * again. The two apps share a database file, so the user is still there.
 */
export async function withOwner(
  check: (app: App, owner: SignedIn) => Promise<void>,
): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), "app-owners-"));
  const before = { url: env.DATABASE_URL, owners: env.SECURITY_OWNERS };
  env.DATABASE_URL = join(folder, "app.sqlite");
  try {
    const first = await createApp();
    const { id } = await signUp(first, "ada@example.com");
    await closeApp(first);
    env.SECURITY_OWNERS = [id];
    const app = await createApp();
    try {
      const signedIn = await app.fetch("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "ada@example.com",
          password: "correct horse battery staple",
        }),
        remoteAddress: "192.0.2.10",
      });
      const cookie = signedIn.headers
        .getSetCookie()
        .map((line) => line.split(";")[0])
        .join("; ");
      await check(app, { id, cookie });
    } finally {
      await closeApp(app);
    }
  } finally {
    env.DATABASE_URL = before.url;
    env.SECURITY_OWNERS = before.owners;
    rmSync(folder, { recursive: true, force: true });
  }
}
