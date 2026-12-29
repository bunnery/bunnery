/**
 * `getAuthSession()` by the caller's own `Request`. A socket-free
 * `router.fetch(request)` serves a copy of it, so `req.request` is not that
 * object; after the fetch threw, `getAuthSession(request)` still answers the
 * session that request resolved, through `bunRequestOf`. Every form: the
 * `BunRequest`, `req.request`, the caller's `Request`, a foreign `Request`
 * and a request-like that `fetch()` serves as passed.
 */
import type { BunRequest, BunResponse, NextFunction } from "@bunnery/common";
import { BunHttpAdapter, BunRouter, noopLogger } from "@bunnery/common";
import { describe, expect, it, setDefaultTimeout } from "bun:test";
import { getAuthSession, mountAuth, sessionMiddleware } from "../lib";
import type { AppAuth } from "./helpers";
import {
  cookieOf,
  jsonPost,
  makeAuth,
  nextEmail,
  ORIGIN,
  PASSWORD,
} from "./helpers";

// Signing up runs better-auth's scrypt hashing, CPU-bound.
setDefaultTimeout(30_000);

/** better-auth with a signed-up user's cookie, and a router whose `/broken` looks the session up, records the request and throws. */
async function failing(lookup = true) {
  const auth = makeAuth();
  const app = new BunHttpAdapter(0, { logger: noopLogger });
  mountAuth(app, auth, { warn: false });
  const up = await app.fetch(
    `${ORIGIN}/api/auth/sign-up/email`,
    jsonPost({ email: nextEmail(), password: PASSWORD, name: "Ann" }),
  );
  expect(up.status).toBe(200);
  const cookie = cookieOf(up);
  const found = await auth.api.getSession({ headers: new Headers({ cookie }) });
  const router = new BunRouter();
  router.setLogger(noopLogger);
  const seen: BunRequest[] = [];
  router.get(
    "/broken",
    lookup
      ? sessionMiddleware(auth)
      : (_req: BunRequest, _res: BunResponse, next: NextFunction) => next(),
    (req: BunRequest) => {
      seen.push(req);
      throw new Error("the database is down");
    },
  );
  return { router, seen, cookie, userId: found?.user.id ?? "" };
}

/** `router.fetch(request)`, which throws, answered by nothing: the caller looks the session up afterwards. */
async function throwing(router: BunRouter, request: Request): Promise<void> {
  await expect(router.fetch(request)).rejects.toThrow("the database is down");
}

describe("getAuthSession() after router.fetch(request) threw", () => {
  it("answers the session by the caller's Request", async () => {
    const { router, seen, cookie, userId } = await failing();
    const request = new Request(`${ORIGIN}/broken`, { headers: { cookie } });
    await throwing(router, request);
    expect(seen[0]?.request).not.toBe(request);
    expect(getAuthSession<AppAuth>(request)?.user.id).toBe(userId);
  });

  it("answers the same session by the BunRequest and by req.request", async () => {
    const { router, seen, cookie, userId } = await failing();
    const request = new Request(`${ORIGIN}/broken`, { headers: { cookie } });
    await throwing(router, request);
    const req = seen[0];
    expect(getAuthSession<AppAuth>(req)?.user.id).toBe(userId);
    expect(getAuthSession<AppAuth>(req.request)?.user.id).toBe(userId);
    expect(getAuthSession(request)).toBe(getAuthSession(req));
  });

  it("answers null for a request without a session, as the BunRequest form does", async () => {
    const { router, seen } = await failing();
    const request = new Request(`${ORIGIN}/broken`);
    await throwing(router, request);
    expect(getAuthSession(request)).toBeNull();
    expect(getAuthSession(seen[0])).toBeNull();
  });

  it("control: throws its TypeError when no session lookup ran on the request", async () => {
    const { router, cookie } = await failing(false);
    const request = new Request(`${ORIGIN}/broken`, { headers: { cookie } });
    await throwing(router, request);
    expect(() => getAuthSession(request)).toThrow(TypeError);
  });

  it("throws its TypeError for a foreign Request", async () => {
    const { router, cookie } = await failing();
    await throwing(
      router,
      new Request(`${ORIGIN}/broken`, { headers: { cookie } }),
    );
    const foreign = new Request(`${ORIGIN}/broken`, { headers: { cookie } });
    expect(() => getAuthSession(foreign)).toThrow(TypeError);
  });

  it("answers it by a request-like, which fetch() serves as passed", async () => {
    const { router, seen, cookie, userId } = await failing();
    const foreign = {
      url: `${ORIGIN}/broken`,
      method: "GET",
      headers: new Headers({ cookie }),
      signal: new AbortController().signal,
      body: null,
      bodyUsed: false,
      arrayBuffer: async () => new ArrayBuffer(0),
    } as unknown as Request;
    await throwing(router, foreign);
    expect(seen[0]?.request).toBe(foreign);
    expect(getAuthSession<AppAuth>(foreign)?.user.id).toBe(userId);
  });
});
