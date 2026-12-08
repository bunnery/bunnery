/**
 * Shared fixtures of the `./auth` tests: a real `betterAuth()` on
 * better-auth's memory adapter with the admin plugin, and the requests its
 * routes expect.
 */
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { admin } from "better-auth/plugins";
import { DEFAULT_CLIENT_IP_HEADER } from "@kingsleyweb/bun-auth";

/** The origin every fixture serves and trusts. */
export const ORIGIN = "http://localhost";

/** A password better-auth's default rules accept. */
export const PASSWORD = "a long passphrase!";

/** A better-auth instance with the admin plugin, on a fresh memory database. */
export function makeAuth() {
  return betterAuth({
    baseURL: ORIGIN,
    secret: "x".repeat(40),
    database: memoryAdapter({
      user: [],
      session: [],
      account: [],
      verification: [],
      rateLimit: [],
    }),
    emailAndPassword: { enabled: true },
    logger: { disabled: true },
    rateLimit: { enabled: false },
    onAPIError: { throw: true },
    advanced: { ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] } },
    plugins: [admin()],
  });
}

/** The fixture instance's type. */
export type AppAuth = ReturnType<typeof makeAuth>;

/** A served-shaped JSON `POST` init (a `Content-Length`, as a served request has). */
export function jsonPost(body: unknown): RequestInit {
  const text = JSON.stringify(body);
  return {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "content-length": String(new TextEncoder().encode(text).byteLength),
      origin: ORIGIN,
    },
    body: text,
  };
}

/** The `Cookie` header that carries a response's `Set-Cookie`s back. */
export function cookieOf(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}

/** A unique e-mail address per call. */
let users = 0;
export function nextEmail(): string {
  users += 1;
  return `user${users}-${crypto.randomUUID().slice(0, 8)}@example.test`;
}

/**
 * Signs a new user up through `fetch` (an adapter's, with better-auth
 * mounted) and answers its session cookie and id.
 */
export async function signUp(
  fetch: (url: string, init: RequestInit) => Promise<Response>,
  auth: AppAuth,
): Promise<{ cookie: string; email: string; userId: string }> {
  const email = nextEmail();
  const up = await fetch(
    `${ORIGIN}/api/auth/sign-up/email`,
    jsonPost({ email, password: PASSWORD, name: "Ann" }),
  );
  if (up.status !== 200) {
    throw new Error(`sign-up answered ${up.status}: ${await up.text()}`);
  }
  const cookie = cookieOf(up);
  const found = await auth.api.getSession({ headers: new Headers({ cookie }) });
  return { cookie, email, userId: found?.user.id ?? "" };
}

/** Gives `userId` the admin plugin's `role` (one or several, comma-separated). */
export async function setRole(
  auth: AppAuth,
  userId: string,
  role: string,
): Promise<void> {
  const context = await auth.$context;
  await context.internalAdapter.updateUser(userId, { role });
}
