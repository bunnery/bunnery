import { describe, expect, it } from "bun:test";
import { createApp } from "../src/app";
import { closeApp } from "../src/lifecycle";

describe("the sign-in pages", () => {
  it("serve the sign-up page at /auth/sign-up", async () => {
    const app = await createApp();
    try {
      const page = await app.fetch("/auth/sign-up");
      expect(page.status).toBe(200);
      expect(page.headers.get("content-type")).toContain("text/html");
    } finally {
      await closeApp(app);
    }
  });
});
