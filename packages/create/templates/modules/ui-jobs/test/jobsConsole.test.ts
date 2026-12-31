import { describe, expect, it } from "bun:test";
import { createApp } from "../src/app";
import { closeApp } from "../src/lifecycle";
import { signUp, withOwner } from "./operators";

/** The jobs console's API: the queues. */
const QUEUES = "/admin/jobs-api/queues";

describe("the jobs console", () => {
  it("answers 401 without a session, and 403 to a user SECURITY_OWNERS does not name", async () => {
    const app = await createApp();
    try {
      expect((await app.fetch(QUEUES)).status).toBe(401);
      const { cookie } = await signUp(app, "grace@example.com");
      expect((await app.fetch(QUEUES, { headers: { cookie } })).status).toBe(
        403,
      );
    } finally {
      await closeApp(app);
    }
  });

  it("shows an owner the app's queue", async () => {
    await withOwner(async (app, owner) => {
      const queues = await app.fetch(QUEUES, {
        headers: { cookie: owner.cookie },
      });
      expect(queues.status).toBe(200);
      expect(JSON.stringify(await queues.json())).toContain('"jobs"');
    });
  });
});
