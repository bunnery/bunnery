/**
 * `createAuthClient` against a real better-auth (`__tests__/helpers.ts`'s
 * `makeAuth()`, the plugin set `routes.gen.ts` was generated from), mounted
 * on bun-common's adapter and called through its socket-free `fetch()`:
 * sign up, sign in (a wrong password too), read the session, call a plugin's
 * route and sign out, each typed by the generated map.
 *
 * A browser keeps the session cookie itself; here {@link CookieJar} does,
 * through the client's own `headers` and `fetch` options.
 */
import type { Client } from "@kingsleyweb/bun-client";
import { UnexpectedStatusError } from "@kingsleyweb/bun-client";
import { BunHttpAdapter, createTestLogger } from "@kingsleyweb/bun-common";
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { mountAuth } from "../../lib";
import { createAuthClient } from "../../lib/client";
import { makeAuth, nextEmail, ORIGIN, PASSWORD } from "../helpers";
import type { Routes } from "./routes.gen";
import { manifest } from "./routes.gen";

// Signing up and in hashes with scrypt, CPU-bound: generous on a loaded machine.
setDefaultTimeout(30_000);

/** Where the fixture mounts better-auth: its default base path. */
const BASE = `${ORIGIN}/api/auth`;

/** Keeps the cookies better-auth sets, and sends them back, as a browser does. */
class CookieJar {
  /** The cookies by name. */
  readonly cookies = new Map<string, string>();

  /** Takes the `Set-Cookie`s of `response`; an expired one is dropped. */
  take(response: Response): void {
    for (const line of response.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at);
      const value = pair.slice(at + 1);
      if (value === "" || /max-age=0/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  /** The `Cookie` header, or `undefined` with none. */
  header(): string | undefined {
    if (this.cookies.size === 0) return undefined;
    return [...this.cookies]
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  }
}

/** An app with better-auth mounted, and a client over it with a cookie jar. */
function setup(baseUrl = BASE) {
  const { logger } = createTestLogger();
  const auth = makeAuth();
  const app = new BunHttpAdapter(0, { logger });
  mountAuth(app, auth);
  const jar = new CookieJar();
  const sent: Request[] = [];
  const client = createAuthClient<Routes>({
    baseUrl,
    manifest,
    // better-auth checks the origin of a mutation: a browser sends it.
    headers: (): Record<string, string> => {
      const cookie = jar.header();
      return cookie === undefined
        ? { origin: ORIGIN }
        : { origin: ORIGIN, cookie };
    },
    fetch: async (request) => {
      sent.push(request);
      const response = await app.fetch(request);
      jar.take(response);
      return response;
    },
    retry: false,
  });
  return { client, jar, sent };
}

/** Signs a new user up through `client`; returns the e-mail. */
async function signUp(client: Client<Routes>): Promise<string> {
  const email = nextEmail();
  const result = await client.post("/sign-up/email", {
    body: { email, password: PASSWORD, name: "Ada" },
  });
  expect(result.ok).toBe(true);
  return email;
}

describe("createAuthClient against a real better-auth", () => {
  it("signs up, reads the session, and signs out, typed by the map", async () => {
    const { client, jar } = setup();
    const before = await client.get("/get-session");
    expect(before.ok && before.data).toBeNull();

    const email = await signUp(client);
    expect(jar.cookies.size).toBeGreaterThan(0);

    const session = await client.get("/get-session");
    expect(session.ok).toBe(true);
    if (!session.ok) return;
    // Typed `{ session: Session; user: User } | null` by the map.
    const user: { email: string } | undefined = session.data?.user;
    expect(user?.email).toBe(email);

    const out = await client.post("/sign-out", { body: {} });
    expect(out.ok).toBe(true);
    const after = await client.get("/get-session");
    expect(after.ok && after.data).toBeNull();
  });

  it("signs in by operation name, and a wrong password is the declared 401", async () => {
    const { client, jar } = setup();
    const email = await signUp(client);
    jar.cookies.clear();

    const wrong = await client.op.signInEmail({
      body: { email, password: `${PASSWORD}?` },
    });
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) {
      expect(wrong.status).toBe(401);
      expect(wrong.error).toMatchObject({ message: expect.any(String) });
    }

    const right = await client.post("/sign-in/email", {
      body: { email, password: PASSWORD },
    });
    expect(right.ok).toBe(true);
    if (right.ok) expect(right.data.user.email).toBe(email);
  });

  it("calls a plugin's route: the organization plugin's create, for the signed-in user", async () => {
    const { client } = setup();
    await signUp(client);
    const slug = `org-${crypto.randomUUID().slice(0, 8)}`;
    const created = await client.post("/organization/create", {
      body: { name: "Acme", slug },
    });
    expect(created.ok).toBe(true);
    const listed = await client.get("/organization/list");
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(JSON.stringify(listed.data)).toContain(slug);
    }
  });

  it("sends to the base URL, a trailing slash dropped", async () => {
    const { client, sent } = setup(`${BASE}//`);
    expect(client.url("/get-session")).toBe(`${BASE}/get-session`);
    const session = await client.get("/get-session");
    expect(session.ok).toBe(true);
    expect(sent.map((request) => request.url)).toEqual([`${BASE}/get-session`]);
  });

  it("negative control: without the jar's cookie the session is gone", async () => {
    const { client, jar } = setup();
    await signUp(client);
    jar.cookies.clear();
    const session = await client.get("/get-session");
    expect(session.ok && session.data).toBeNull();
  });
});

describe("the credentials mode", () => {
  // Bun's `Request` ignores `credentials` and always reads "include"
  // (oven-sh/bun#49880, first reported as #17052), so the mode is read from
  // what the client gives the `Request` constructor. Read the request itself
  // once a stable Bun fixes it.
  const Native = globalThis.Request;
  afterEach(() => {
    globalThis.Request = Native;
  });

  /** The `credentials` each `new Request()` was given while `run` ran. */
  async function credentialsSent(run: () => Promise<unknown>) {
    const seen: RequestInit["credentials"][] = [];
    globalThis.Request = new Proxy(Native, {
      construct(target, args: [unknown, RequestInit?]) {
        seen.push(args[1]?.credentials);
        return Reflect.construct(target, args) as Request;
      },
    });
    try {
      await run();
    } finally {
      globalThis.Request = Native;
    }
    return seen;
  }

  /** A fetch that answers every request with a `null` session. */
  const answerNull = async () => Response.json(null);

  it('is "include" by default, so the session cookie goes cross-origin too', async () => {
    const client = createAuthClient<Routes>({
      baseUrl: BASE,
      fetch: answerNull,
    });
    expect(await credentialsSent(() => client.get("/get-session"))).toEqual([
      "include",
    ]);
  });

  it("is the app's when it sets one (the negative control)", async () => {
    const client = createAuthClient<Routes>({
      baseUrl: BASE,
      fetch: answerNull,
      credentials: "same-origin",
    });
    expect(await credentialsSent(() => client.get("/get-session"))).toEqual([
      "same-origin",
    ]);
  });
});

describe("an answer's status, with and without the manifest (#915)", () => {
  /** A fetch that answers every request with `status`. */
  const answer = (status: number) => async () =>
    Response.json({ message: "no" }, { status });

  it("without the manifest, an error status is { ok: false }, declared or not", async () => {
    for (const status of [401, 418]) {
      const client = createAuthClient<Routes>({
        baseUrl: BASE,
        fetch: answer(status),
        retry: false,
      });
      const result = await client.get("/get-session");
      expect(result).toMatchObject({
        ok: false,
        status,
        error: { message: "no" },
      });
    }
  });

  it("without the manifest, op has no operations", () => {
    const client = createAuthClient<Routes>({ baseUrl: BASE, retry: false });
    expect(() => client.op.signOut({ body: {} })).toThrow(
      'No operation "signOut"',
    );
  });

  it("with the manifest, a declared error status is { ok: false }", async () => {
    const client = createAuthClient<Routes>({
      baseUrl: BASE,
      manifest,
      fetch: answer(401),
      retry: false,
    });
    expect(await client.get("/get-session")).toMatchObject({
      ok: false,
      status: 401,
    });
  });

  it("with the manifest, an undeclared status throws UnexpectedStatusError (the control: without it, the same 418 is returned)", async () => {
    const client = createAuthClient<Routes>({
      baseUrl: BASE,
      manifest,
      fetch: answer(418),
      retry: false,
    });
    const thrown: unknown = await client
      .get("/get-session")
      .catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(UnexpectedStatusError);
    expect(thrown).toMatchObject({ status: 418, key: "GET /get-session" });
  });

  it('with the manifest and undeclaredStatus: "result", an undeclared status is { ok: false }', async () => {
    const client = createAuthClient<Routes>({
      baseUrl: BASE,
      manifest,
      fetch: answer(418),
      retry: false,
    });
    expect(
      await client.get("/get-session", { undeclaredStatus: "result" }),
    ).toMatchObject({ ok: false, status: 418 });
  });

  it("with throwOnError and no manifest, an error status throws HttpError", async () => {
    const client = createAuthClient<Routes, { throwOnError: true }>({
      baseUrl: BASE,
      throwOnError: true,
      fetch: answer(401),
      retry: false,
    });
    await expect(client.get("/get-session")).rejects.toMatchObject({
      name: "HttpError",
      status: 401,
    });
  });
});

describe("createAuthClient's options", () => {
  it("passes bun-client's options through: throwOnError", async () => {
    const client = createAuthClient<Routes, { throwOnError: true }>({
      baseUrl: BASE,
      manifest,
      throwOnError: true,
      fetch: async () => Response.json({ message: "no" }, { status: 401 }),
      retry: false,
    });
    await expect(
      client.post("/sign-in/email", {
        body: { email: "a@example.test", password: PASSWORD },
      }),
    ).rejects.toMatchObject({ name: "HttpError", status: 401 });
  });

  it("refuses options that are not an object, and a missing or blank baseUrl", () => {
    const call = createAuthClient as (options: unknown) => unknown;
    expect(() => call(undefined)).toThrow(TypeError);
    expect(() => call(null)).toThrow("options must be an object");
    expect(() => call({})).toThrow("baseUrl must be better-auth's base URL");
    expect(() => call({ baseUrl: "  " })).toThrow(TypeError);
    expect(() => call({ baseUrl: 42 })).toThrow(TypeError);
    expect(() => call({ baseUrl: "/api/auth" })).not.toThrow();
  });
});
