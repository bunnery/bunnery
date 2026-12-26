import { describe, expect, it } from "bun:test";
import { createApp } from "../src/app";
import { closeApp } from "../src/lifecycle";

/** Tries to sign in from `address` with a wrong password. */
function signIn(app: Awaited<ReturnType<typeof createApp>>, address: string) {
  return app.fetch("/api/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "ada@example.com", password: "wrong" }),
    remoteAddress: address,
  });
}

describe("security", () => {
  it("refuses the sixth sign-in within a minute from one address", async () => {
    const app = await createApp();
    try {
      for (let attempt = 1; attempt <= 5; attempt++) {
        expect((await signIn(app, "203.0.113.7")).status).toBe(401);
      }
      const refused = await signIn(app, "203.0.113.7");
      expect(refused.status).toBe(429);
      expect(refused.headers.get("retry-after")).not.toBeNull();
      // Another address is counted on its own.
      expect((await signIn(app, "198.51.100.9")).status).toBe(401);
    } finally {
      await closeApp(app);
    }
  });

  it("sets the security headers on every answer", async () => {
    const app = await createApp();
    try {
      const response = await app.fetch("/health");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    } finally {
      await closeApp(app);
    }
  });
});
