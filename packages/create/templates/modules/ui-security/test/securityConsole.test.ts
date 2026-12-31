import { describe, expect, it } from "bun:test";
import { createApp } from "../src/app";
import { closeApp } from "../src/lifecycle";
import { signUp, withOwner } from "./operators";

/** The security console's API: the services it protects. */
const SERVICES = "/admin/security-api/services";

describe("the security console", () => {
  it("sends a browser that is not signed in to the sign-in page", async () => {
    const app = await createApp();
    try {
      const page = await app.fetch("/admin/security", {
        headers: { accept: "text/html" },
      });
      expect(page.status).toBe(303);
      expect(page.headers.get("location")).toStartWith("/auth/sign-in?");
    } finally {
      await closeApp(app);
    }
  });

  it("answers 401 without a session, and 403 to a user SECURITY_OWNERS does not name", async () => {
    const app = await createApp();
    try {
      expect((await app.fetch(SERVICES)).status).toBe(401);
      const { cookie } = await signUp(app, "grace@example.com");
      expect((await app.fetch(SERVICES, { headers: { cookie } })).status).toBe(
        403,
      );
    } finally {
      await closeApp(app);
    }
  });

  it("lets an owner in, once their id is in SECURITY_OWNERS", async () => {
    await withOwner(async (app, owner) => {
      const services = await app.fetch(SERVICES, {
        headers: { cookie: owner.cookie },
      });
      expect(services.status).toBe(200);
      // Anyone else is still refused.
      const { cookie } = await signUp(app, "grace@example.com");
      expect((await app.fetch(SERVICES, { headers: { cookie } })).status).toBe(
        403,
      );
    });
  });
});
