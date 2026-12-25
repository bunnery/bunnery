/**
 * The end-to-end host itself, over HTTP: a sign-up on the real better-auth
 * over SQLite sends its verification e-mail to the sink, the link verifies
 * the address, the password then signs in, and a reset request mails a reset
 * link whose token sets a new password. The pages' config names this
 * instance, served beside it.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { AuthHost } from "./host";
import { startAuthHost } from "./host";

describe("the sign-in pages' e2e host", () => {
  let host: AuthHost;
  beforeAll(async () => {
    host = await startAuthHost();
  });
  afterAll(async () => {
    await host.close();
  });

  /** A JSON POST to better-auth, from the page's origin. */
  const post = (path: string, body: unknown) =>
    fetch(`${host.origin}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: host.origin },
      body: JSON.stringify(body),
    });

  it("serves the pages' configuration for the instance", async () => {
    const response = await fetch(`${host.origin}/auth/config.json`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      basePath: "/auth",
      description: {
        authBase: "/api/auth",
        signUp: { enabled: true, verifyEmail: true },
        password: { reset: true },
      },
    });
  });

  it("mails the verification link, which verifies; then signs in, and resets by mail", async () => {
    const email = "ada@example.com";
    const signUp = await post("/sign-up/email", {
      email,
      password: "correct horse battery",
      name: "Ada",
    });
    expect(signUp.status).toBe(200);
    const verify = await host.nextMail("verify-email", email);
    expect(verify.url).toStartWith(`${host.origin}/api/auth/verify-email`);
    const before = await post("/sign-in/email", {
      email,
      password: "correct horse battery",
    });
    expect(before.status).toBe(403);
    const verified = await fetch(verify.url, { redirect: "manual" });
    expect([200, 302]).toContain(verified.status);
    const signIn = await post("/sign-in/email", {
      email,
      password: "correct horse battery",
    });
    expect(signIn.status).toBe(200);

    const request = await post("/request-password-reset", {
      email,
      redirectTo: `${host.origin}/auth/reset-password`,
    });
    expect(request.status).toBe(200);
    const reset = await host.nextMail("reset-password", email);
    const changed = await post("/reset-password", {
      newPassword: "a new long passphrase",
      token: reset.token,
    });
    expect(changed.status).toBe(200);
    expect(
      (
        await post("/sign-in/email", {
          email,
          password: "a new long passphrase",
        })
      ).status,
    ).toBe(200);
  });
});
