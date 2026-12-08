/**
 * `authOperator` and `sessionStepUp` (plan §8.1, §8.2) as a real
 * `createSecurityApi`'s `authenticate` and `stepUp`, over a real
 * `betterAuth()` mounted beside it: the session's user is the operator, a
 * request without one is a `401`, and a guarded change goes ahead only on a
 * session created within `maxAge`.
 */
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "bun:test";
import type { BunRequest } from "@kingsleyweb/bun-common";
import { BunHttpAdapter, ConfigError } from "@kingsleyweb/bun-common";
import { createSecurityApi } from "@kingsleyweb/bun-security/control";
import type { Operator, StepUpHook } from "@kingsleyweb/bun-security/control";
import { memoryStore } from "@kingsleyweb/bun-security/store";
import { mountAuth } from "../../lib";
import { authOperator, sessionStepUp } from "../../lib/security";
import { cookieOf, jsonPost, ORIGIN, PASSWORD } from "../helpers";
import { ageSessions, makeAuthWithDb, signUp } from "./fixtures";

/** The step-up page the tests name. */
const REAUTH = "https://app.example/sign-in?step-up=1";

/** An adapter with better-auth mounted and a security API authenticated by its sessions. */
async function host(options: { stepUp?: boolean } = {}) {
  const { auth, db } = makeAuthWithDb();
  const app = new BunHttpAdapter(0, { logger: () => {} });
  mountAuth(app, auth, { warn: false });
  const owner = await signUp(app, "Owner");
  const authenticate: (req: BunRequest) => Promise<Operator | null> =
    authOperator(auth);
  const stepUp: StepUpHook = sessionStepUp(auth, {
    maxAge: "10m",
    challenge: () => REAUTH,
  });
  const api = createSecurityApi({
    store: memoryStore(),
    authenticate,
    owners: [owner.id],
    ...(options.stepUp === false ? { allowWithoutStepUp: true } : { stepUp }),
    bans: { apiKeys: false, users: false },
    signing: { keyId: "k", sign: () => new Uint8Array(64) },
    audit: {
      signing: {
        keyId: "ak",
        privateKey: generateKeyPairSync("ed25519").privateKey,
      },
      allowNoExternalCheckpoints: true,
    },
    basePath: "/admin/security-api",
  });
  app.use(api.basePath, api.router);
  /** Calls the security API with `cookie` (none: anonymous). */
  const call = async (
    method: string,
    path: string,
    cookie: string | undefined,
    body?: unknown,
  ) => {
    const response = await app.fetch(`${api.basePath}${path}`, {
      method,
      headers: {
        origin: ORIGIN,
        "x-bun-security-csrf": "1",
        ...(cookie === undefined ? {} : { cookie }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: (text === "" ? {} : JSON.parse(text)) as Record<string, unknown>,
    };
  };
  return { app, api, auth, db, owner, call };
}

describe("authOperator", () => {
  it("authenticates the control plane by the session: 200 with the cookie, 401 without, 403 for a user who is not an operator", async () => {
    const { app, owner, call } = await host({ stepUp: false });
    expect((await call("GET", "/meta", owner.cookie)).status).toBe(200);
    expect((await call("GET", "/meta", undefined)).status).toBe(401);
    expect(
      (await call("GET", "/meta", "better-auth.session_token=forged")).status,
    ).toBe(401);
    // Signed in, but bound to no role: authenticated, then refused.
    const other = await signUp(app, "Other");
    const asOther = await call("POST", "/groups", other.cookie, {
      id: "g",
      name: "G",
    });
    expect(asOther.status).toBe(403);
    const asOwner = await call("POST", "/groups", owner.cookie, {
      id: "g",
      name: "G",
    });
    expect(asOwner.status).toBe(201);
  }, 30_000);

  it("is the user id, the user's name and the session id (never the token)", async () => {
    const { auth, app, db, owner } = await host({ stepUp: false });
    const seen: unknown[] = [];
    app.get("/who", async (req, res) => {
      seen.push(await authOperator(auth)(req));
      seen.push(
        await authOperator(auth, { name: (user) => `op:${user.email}` })(req),
      );
      res.send("ok");
    });
    await app.fetch("/who", { headers: { cookie: owner.cookie } });
    await app.fetch("/who");
    const session = db.session.find((row) => row.userId === owner.id);
    expect(seen).toEqual([
      { id: owner.id, name: "Owner", sessionId: session?.id },
      { id: owner.id, name: `op:${owner.email}`, sessionId: session?.id },
      null,
      null,
    ]);
    expect(JSON.stringify(seen)).not.toContain(String(session?.token));
  }, 30_000);

  it("an open live stream ends once its session is signed out; another user's stays", async () => {
    const { app, api, owner } = await host({ stepUp: false });
    const other = await signUp(app, "Other");
    const open = async (cookie: string) => {
      const response = await app.fetch(`${api.basePath}/live`, {
        headers: { cookie },
      });
      expect(response.status).toBe(200);
      return response.text();
    };
    const ended = open(owner.cookie);
    const stays = open(other.cookie);
    const { hub } = api.live;
    while (hub.size < 2) await Bun.sleep(5);
    await hub.reauthorize();
    expect(hub.size).toBe(2);
    await app.fetch(
      "/api/auth/sign-out",
      jsonPost({}, { cookie: owner.cookie }),
    );
    await hub.reauthorize();
    await ended;
    expect(hub.sessionsOf({ id: owner.id })).toBe(0);
    expect(hub.sessionsOf({ id: other.id })).toBe(1);
    api.live.close();
    await stays;
  }, 30_000);

  it("falls back to the e-mail address for a user without a name, and refuses what is not an instance", async () => {
    const { auth, app, owner, db } = await host({ stepUp: false });
    const user = db.user.find((row) => row.id === owner.id);
    if (user) user.name = "";
    let seen: unknown;
    app.get("/who", async (req, res) => {
      seen = await authOperator(auth)(req);
      res.send("ok");
    });
    await app.fetch("/who", { headers: { cookie: owner.cookie } });
    expect(seen).toMatchObject({ id: owner.id, name: owner.email });
    expect(() => authOperator({} as never)).toThrow(ConfigError);
    expect(() => authOperator(auth, { name: "x" as never })).toThrow(TypeError);
  }, 30_000);
});

describe("sessionStepUp", () => {
  it("answers a guarded change 401 with the challenge URL once the session is older than maxAge, and lets it through after a fresh sign-in", async () => {
    const { app, db, owner, call } = await host();
    expect(
      (
        await call("PUT", "/policies/global/draft", owner.cookie, {
          policy: {},
          revision: null,
        })
      ).status,
    ).toBe(200);
    // The session, made eleven minutes ago: step-up is asked for.
    ageSessions(db, 11 * 60_000);
    const stale = await call("POST", "/policies/global/publish", owner.cookie, {
      expectedHead: null,
    });
    expect([stale.status, stale.body.code, stale.body.stepUpUrl]).toEqual([
      401,
      "step_up_required",
      REAUTH,
    ]);
    // Signing in again makes a new session: the change goes ahead.
    const again = await app.fetch(
      "/api/auth/sign-in/email",
      jsonPost({ email: owner.email, password: PASSWORD }),
    );
    expect(again.status).toBe(200);
    const fresh = await call(
      "POST",
      "/policies/global/publish",
      cookieOf(again),
      {
        expectedHead: null,
      },
    );
    expect(fresh.status).toBe(200);
  }, 30_000);

  it("verify: only the operator's own session, the same one when named, within maxAge", async () => {
    const { auth, app, db, owner } = await host();
    const hook = sessionStepUp(auth, {
      maxAge: { minutes: 10 },
      challenge: () => REAUTH,
    });
    const sessionId = String(
      db.session.find((row) => row.userId === owner.id)?.id,
    );
    const answers: boolean[] = [];
    app.get("/verify", async (req, res) => {
      answers.push(await hook.verify(req, { id: owner.id }));
      answers.push(await hook.verify(req, { id: owner.id, sessionId }));
      answers.push(
        await hook.verify(req, { id: owner.id, sessionId: "another" }),
      );
      answers.push(await hook.verify(req, { id: "someone-else" }));
      res.send(hook.challenge(req));
    });
    const challenge = await app.fetch("/verify", {
      headers: { cookie: owner.cookie },
    });
    expect(await challenge.text()).toBe(REAUTH);
    expect(answers).toEqual([true, true, false, false]);
    answers.length = 0;
    await app.fetch("/verify");
    expect(answers).toEqual([false, false, false, false]);
    answers.length = 0;
    ageSessions(db, 10 * 60_000 + 5_000);
    await app.fetch("/verify", { headers: { cookie: owner.cookie } });
    expect(answers).toEqual([false, false, false, false]);
  }, 30_000);

  it("refuses a maxAge that is not a positive duration and a missing challenge (factors: factors.test.ts)", () => {
    const { auth } = makeAuthWithDb();
    const challenge = () => REAUTH;
    expect(() =>
      sessionStepUp(auth, {
        maxAge: "10m",
        challenge,
        // @ts-expect-error -- not a factor (plan §8.2, E18).
        factors: ["two-factor"],
      }),
    ).toThrow(ConfigError);
    expect(() => sessionStepUp(auth, { maxAge: "0s", challenge })).toThrow(
      ConfigError,
    );
    expect(() => sessionStepUp(auth, { maxAge: "soon", challenge })).toThrow(
      ConfigError,
    );
    expect(() =>
      sessionStepUp(auth, { maxAge: 600 as never, challenge }),
    ).toThrow(ConfigError);
    expect(() => sessionStepUp(auth, { maxAge: "10m" } as never)).toThrow(
      /challenge is required/,
    );
    expect(() =>
      sessionStepUp({} as never, { maxAge: "10m", challenge }),
    ).toThrow(ConfigError);
  });
});
