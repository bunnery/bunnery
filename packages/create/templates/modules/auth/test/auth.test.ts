import { describe, expect, it } from "bun:test";
import { createApp } from "../src/app";
import { closeApp } from "../src/lifecycle";

type App = Awaited<ReturnType<typeof createApp>>;

/** Posts `body` as JSON to one of better-auth's routes. */
function post<Body>(
  app: App,
  path: string,
  body: Body,
  address = "192.0.2.10",
) {
  return app.fetch(`/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    remoteAddress: address,
  });
}

/** The session cookie of a response, as a `cookie` header sends it back. */
function cookieOf(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}

const ada = {
  email: "ada@example.com",
  password: "correct horse battery staple",
  name: "Ada",
};

describe("auth", () => {
  // test/setup.ts gives every app an empty in-memory database and a secret
  // made for the run.
  it("signs up, signs in, and answers /me for the session", async () => {
    const app = await createApp();
    try {
      expect((await post(app, "/sign-up/email", ada)).status).toBe(200);
      const signedIn = await post(app, "/sign-in/email", {
        email: ada.email,
        password: ada.password,
      });
      expect(signedIn.status).toBe(200);
      const me = await app.fetch("/me", {
        headers: { cookie: cookieOf(signedIn) },
      });
      expect(me.status).toBe(200);
      expect(await me.json()).toMatchObject({
        email: ada.email,
        name: ada.name,
      });
    } finally {
      await closeApp(app);
    }
  });

  it("refuses a wrong password, and /me without a session", async () => {
    const app = await createApp();
    try {
      await post(app, "/sign-up/email", ada);
      const wrong = await post(app, "/sign-in/email", {
        email: ada.email,
        password: "not the password",
      });
      expect(wrong.status).toBe(401);
      expect(wrong.headers.getSetCookie()).toEqual([]);
      const me = await app.fetch("/me");
      expect(me.status).toBe(401);
      expect(await me.json()).toMatchObject({ code: "UNAUTHORIZED" });
    } finally {
      await closeApp(app);
    }
  });
});
