/**
 * `SecurityModule` beside `AuthModule` (bunnery/bunnery#1172): better-auth
 * answers on the adapter's router, ahead of Nest's guards, so
 * `SecurityGuard` never runs on its routes. `AuthModule` puts the
 * module's route stage on better-auth's base path instead, after its
 * `before` handlers and `encrypted`'s decryption and ahead of better-auth:
 * `identify` reads the attempted username and the per-account limit
 * counts, a refusal is answered as on a Nest route (encrypted when the
 * route is), the early stage still refuses before decryption, and a request
 * is never counted twice.
 *
 * `reflect-metadata` is imported last per the import-sort rule.
 */
import type { BunRequest, NextFunction, RouterHandler } from "@bunnery/common";
import type { SecurityIdentity, SecurityPolicy } from "@bunnery/security";
import type {
  ArgumentsHost,
  DynamicModule,
  INestApplication,
} from "@nestjs/common";
import type { SecurityModuleOptions } from "../lib/security";
import { authSignInProfiles } from "@bunnery/auth/security";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import {
  captchaProviders,
  challenges,
  powChallenge,
  turnstile,
} from "@bunnery/security/challenge";
import { fakeCaptchaVerifier } from "@bunnery/security/testing";
import { Controller, Module, Post } from "@nestjs/common";
import { BaseExceptionFilter, NestFactory } from "@nestjs/core";
import {
  afterAll,
  afterEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
  spyOn,
} from "bun:test";
import { BunHttpAdapter } from "../lib";
import { AuthModule } from "../lib/auth";
import { EncryptionModule } from "../lib/encryption";
import { SecurityModule, SecurityProfile } from "../lib/security";
import { SECURITY_ROUTE_STAGE } from "../lib/security/security.constants";
import { makeAuth, nextEmail, ORIGIN, PASSWORD } from "./authFixtures";
import { KEYS } from "./encryptionFixtures";
import "reflect-metadata";

// better-auth's scrypt hashing is CPU-bound.
setDefaultTimeout(30_000);

/** A secret of the length `createSecurity` asks for. */
const SECRET = "a-test-secret-of-at-least-thirty-two-bytes";

/** Two sign-ins a day per address and attempted account, on `login` routes. */
const PER_ACCOUNT: SecurityPolicy = {
  limits: [
    {
      id: "test.login-account",
      limit: 2,
      window: "1d",
      key: ["ip", "username"],
      profile: "login",
    },
  ],
};

/** One request a minute per address, decided in the early stage. */
const PER_ADDRESS: SecurityPolicy = {
  limits: [{ id: "test.per-address", limit: 1, window: "1m", key: ["ip"] }],
};

/** The CAPTCHA provider's verify endpoint: every token passes. */
const fake = await fakeCaptchaVerifier({
  hostname: "localhost",
  fallback: "pass",
});
afterAll(() => fake.close());

/** Applications to close after each test. */
const apps: INestApplication[] = [];

afterEach(async () => {
  for (const app of apps.splice(0).reverse()) await app.close();
});

/** A controller with a Nest route of the `login` profile, to compare refusals with. */
@Controller()
class LoginController {
  @Post("login")
  @SecurityProfile("login")
  login() {
    return { ok: true };
  }
}

/** The better-auth instance, its sign-in profiles, and an `identify` that counts its calls. */
function signInSetup() {
  const auth = makeAuth();
  const signIn = authSignInProfiles(auth);
  const seen: (SecurityIdentity | undefined)[] = [];
  const identify = async (
    req: BunRequest,
  ): Promise<SecurityIdentity | undefined> => {
    // The Nest route's caller is named by a header; better-auth's by its body.
    const named = req.request.headers.get("x-username");
    const found =
      named === null ? await signIn.identify(req) : { username: named };
    seen.push(found);
    return found;
  };
  return { auth, signIn, identify, seen };
}

/** `SecurityModule.forRoot()`'s options over `policy`. */
function securityOptions(
  policy: SecurityPolicy,
  identify: (req: BunRequest) => Promise<SecurityIdentity | undefined>,
  extra: Partial<SecurityModuleOptions> = {},
): SecurityModuleOptions {
  return {
    policy,
    secret: SECRET,
    identify,
    logger: () => {},
    ...extra,
  } as SecurityModuleOptions;
}

/** Boots `imports` with the login controller; `signIn`'s markers on the adapter first. */
async function boot(
  imports: DynamicModule[],
  signIn: { router: RouterHandler | object },
  adapter: BunHttpAdapter = new BunHttpAdapter(0),
) {
  adapter.use(signIn.router as RouterHandler);
  @Module({ imports, controllers: [LoginController] })
  class AppModule {}
  const app = await NestFactory.create(AppModule, adapter, {
    logger: false,
    abortOnError: false,
  });
  apps.push(app);
  await app.init();
  return { app, adapter };
}

/** A plain JSON `POST` to better-auth from `client`. */
function post(
  adapter: BunHttpAdapter,
  path: string,
  body: unknown,
  client = "203.0.113.9",
): Promise<Response> {
  return adapter.fetch(`${ORIGIN}/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify(body),
    remoteAddress: client,
  });
}

/** Signs a user up, then signs in with a wrong password three times: the statuses. */
async function wrongPasswordThrice(
  adapter: BunHttpAdapter,
  client = "203.0.113.9",
): Promise<{ statuses: number[]; last: Response }> {
  const email = nextEmail();
  const up = await post(
    adapter,
    "/sign-up/email",
    { email, password: PASSWORD, name: "Ada" },
    client,
  );
  expect(up.status).toBe(200);
  const statuses: number[] = [];
  let last: Response | undefined;
  for (let i = 0; i < 3; i++) {
    last = await post(
      adapter,
      "/sign-in/email",
      { email, password: "not the password" },
      client,
    );
    statuses.push(last.status);
  }
  return { statuses, last: last! };
}

/** A response's headers without the ones that differ between any two answers. */
/**
 * A response's headers, without those that differ between two answers given a
 * moment apart: `date`, `content-length`, and `retry-after`, which counts the
 * seconds left in the window and so can tick between them (compared apart).
 */
function headersOf(response: Response): Record<string, string> {
  const out: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    if (name !== "date" && name !== "content-length" && name !== "retry-after")
      out[name] = value;
  });
  return out;
}

describe("SecurityModule's route stage on AuthModule's routes", () => {
  it("counts sign-ins per account: [401, 401, 429], identify called with the username", async () => {
    const { auth, signIn, identify, seen } = signInSetup();
    const { adapter } = await boot(
      [
        SecurityModule.forRoot(securityOptions(PER_ACCOUNT, identify)),
        AuthModule.forRoot({ auth, warn: false }),
      ],
      signIn,
    );
    const { statuses, last } = await wrongPasswordThrice(adapter);
    expect(statuses).toEqual([401, 401, 429]);
    expect(seen.filter((found) => found?.username !== undefined).length).toBe(
      3,
    );
    expect(await last.json()).toEqual({
      type: "about:blank",
      title: "Too Many Requests",
      status: 429,
      code: "rate_limited",
    });
  });

  it("answers a refusal exactly as a Nest route's: status, body and headers", async () => {
    const { auth, signIn, identify } = signInSetup();
    const { adapter } = await boot(
      [
        SecurityModule.forRoot(securityOptions(PER_ACCOUNT, identify)),
        AuthModule.forRoot({ auth, warn: false }),
      ],
      signIn,
    );
    const { last: onAuth } = await wrongPasswordThrice(adapter, "198.51.100.1");
    let onNest: Response | undefined;
    for (let i = 0; i < 3; i++) {
      onNest = await adapter.fetch(`${ORIGIN}/login`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          "x-username": "ada",
        },
        body: "{}",
        remoteAddress: "198.51.100.2",
      });
    }
    expect(onNest!.status).toBe(429);
    expect(onAuth.status).toBe(onNest!.status);
    expect(headersOf(onAuth)).toEqual(headersOf(onNest!));
    const wait = (response: Response) =>
      Number(response.headers.get("retry-after"));
    expect(wait(onNest!)).toBeGreaterThan(0);
    expect(Math.abs(wait(onAuth) - wait(onNest!))).toBeLessThanOrEqual(1);
    expect(await onAuth.text()).toBe(await onNest!.text());
  });

  it("forRootAsync for both modules, either import order", async () => {
    for (const order of ["security first", "auth first"]) {
      const { auth, signIn, identify } = signInSetup();
      const security = SecurityModule.forRootAsync({
        useFactory: () => securityOptions(PER_ACCOUNT, identify),
      });
      const authModule = AuthModule.forRootAsync({
        useFactory: async () => await Promise.resolve({ auth, warn: false }),
      });
      const { adapter } = await boot(
        order === "security first"
          ? [security, authModule]
          : [authModule, security],
        signIn,
      );
      expect([order, (await wrongPasswordThrice(adapter)).statuses]).toEqual([
        order,
        [401, 401, 429],
      ]);
    }
  });

  it("forRoot in either import order", async () => {
    for (const order of ["security first", "auth first"]) {
      const { auth, signIn, identify } = signInSetup();
      const security = SecurityModule.forRoot(
        securityOptions(PER_ACCOUNT, identify),
      );
      const authModule = AuthModule.forRoot({ auth, warn: false });
      const { adapter } = await boot(
        order === "security first"
          ? [security, authModule]
          : [authModule, security],
        signIn,
      );
      expect([order, (await wrongPasswordThrice(adapter)).statuses]).toEqual([
        order,
        [401, 401, 429],
      ]);
    }
  });

  it("a SecurityModule that is not global still reaches better-auth's routes", async () => {
    const { auth, signIn, identify } = signInSetup();
    const { adapter } = await boot(
      [
        SecurityModule.forRoot(
          securityOptions(PER_ACCOUNT, identify, { isGlobal: false }),
        ),
        AuthModule.forRoot({ auth, warn: false }),
      ],
      signIn,
    );
    expect((await wrongPasswordThrice(adapter)).statuses).toEqual([
      401, 401, 429,
    ]);
  });

  it("the route stage runs after encrypted's decryption: the sign-in and its 429 are encrypted", async () => {
    const { auth, signIn, identify, seen } = signInSetup();
    const { adapter } = await boot(
      [
        EncryptionModule.forRoot({ keys: KEYS.privateKey }),
        SecurityModule.forRoot(securityOptions(PER_ACCOUNT, identify)),
        AuthModule.forRoot({ auth, warn: false, encrypted: true }),
      ],
      signIn,
    );
    const secureFetch = encryptedFetch(
      createEncryptor({ publicKeys: KEYS.publicKey }),
      {
        fetch: async (request) =>
          await adapter.fetch(request as Parameters<typeof adapter.fetch>[0], {
            remoteAddress: "203.0.113.20",
          }),
      },
    );
    const send = (path: string, body: unknown) =>
      secureFetch(`${ORIGIN}/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify(body),
      });
    const email = nextEmail();
    const up = await send("/sign-up/email", {
      email,
      password: PASSWORD,
      name: "Ada",
    });
    expect([up.status, up.encrypted]).toEqual([200, true]);
    const answers: [number, boolean][] = [];
    let last: Awaited<ReturnType<typeof send>> | undefined;
    for (let i = 0; i < 3; i++) {
      last = await send("/sign-in/email", { email, password: "wrong one!" });
      answers.push([last.status, last.encrypted]);
    }
    expect(answers).toEqual([
      [401, true],
      [401, true],
      [429, true],
    ]);
    expect(((await last!.json()) as { code: string }).code).toBe(
      "rate_limited",
    );
    // identify read the opened body, never the ciphertext.
    expect(seen.filter((found) => found?.username === email).length).toBe(3);
  });

  it("an address-only limit still refuses in the early stage, before the decryption and before", async () => {
    const { auth, signIn, identify } = signInSetup();
    let reached = 0;
    const counter = (_req: BunRequest, _res: unknown, next: NextFunction) => {
      reached += 1;
      next();
    };
    const { adapter } = await boot(
      [
        EncryptionModule.forRoot({ keys: KEYS.privateKey }),
        SecurityModule.forRoot(securityOptions(PER_ADDRESS, identify)),
        AuthModule.forRoot({
          auth,
          warn: false,
          encrypted: { required: false },
          before: [counter as RouterHandler],
        }),
      ],
      signIn,
    );
    const first = await post(adapter, "/sign-in/email", {
      email: nextEmail(),
      password: "x",
    });
    const second = await post(adapter, "/sign-in/email", {
      email: nextEmail(),
      password: "x",
    });
    expect(first.status).toBe(401);
    expect(second.status).toBe(429);
    expect(second.headers.get("content-type")).toContain(
      "application/problem+json",
    );
    expect(reached).toBe(1);
  });

  it("never counts a request twice: a mount's stage, then SecurityGuard on the same request", async () => {
    const { auth, signIn } = signInSetup();
    const identify = async () => await Promise.resolve({ user: "ada" });
    const adapter = new BunHttpAdapter(0);
    const { app } = await (async () => {
      adapter.use(signIn.router);
      @Module({
        imports: [
          SecurityModule.forRoot(
            securityOptions(
              {
                limits: [
                  {
                    id: "test.per-user",
                    limit: 2,
                    window: "1m",
                    key: ["user"],
                  },
                ],
              },
              identify,
            ),
          ),
          AuthModule.forRoot({ auth, warn: false }),
        ],
        controllers: [LoginController],
      })
      class AppModule {}
      const created = await NestFactory.create(AppModule, adapter, {
        logger: false,
        abortOnError: false,
      });
      apps.push(created);
      return { app: created };
    })();
    // The mount stage ahead of a Nest route: both run on these requests.
    adapter.use("/login", app.get<RouterHandler>(SECURITY_ROUTE_STAGE));
    await app.init();
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) {
      const response = await adapter.fetch(`${ORIGIN}/login`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: "{}",
        remoteAddress: "192.0.2.50",
      });
      statuses.push(response.status);
    }
    expect(statuses).toEqual([201, 201, 429]);
  });

  it("hands Nest's filter an http host that refuses to be read as rpc or ws", async () => {
    const { auth, signIn } = signInSetup();
    const identify = async () => await Promise.resolve({ user: "ada" });
    const adapter = new BunHttpAdapter(0);
    adapter.use(signIn.router);
    @Module({
      imports: [
        SecurityModule.forRoot(
          securityOptions(
            {
              limits: [
                { id: "test.host", limit: 1, window: "1m", key: ["user"] },
              ],
            },
            identify,
          ),
        ),
        AuthModule.forRoot({ auth, warn: false }),
      ],
      controllers: [LoginController],
    })
    class AppModule {}
    const app = await NestFactory.create(AppModule, adapter, {
      logger: false,
      abortOnError: false,
    });
    apps.push(app);
    adapter.use("/login", app.get<RouterHandler>(SECURITY_ROUTE_STAGE));
    await app.init();
    // Calls through: the spy only records the host Nest's filter is given.
    const spy = spyOn(BaseExceptionFilter.prototype, "catch");
    let host: ArgumentsHost | undefined;
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 2; i++) {
        const response = await adapter.fetch(`${ORIGIN}/login`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: ORIGIN },
          body: "{}",
          remoteAddress: "192.0.2.51",
        });
        statuses.push(response.status);
      }
      expect(statuses).toEqual([201, 429]);
      host = spy.mock.calls[0]?.[1];
    } finally {
      spy.mockRestore();
    }
    expect(host?.getType()).toBe("http");
    expect(() => host?.switchToRpc()).toThrow("not an RPC context");
    expect(() => host?.switchToWs()).toThrow("not a WebSocket context");
  });

  it("answers a route-stage challenge with the flow's problem, or its page for a browser", async () => {
    const { auth, signIn } = signInSetup();
    const { adapter } = await boot(
      [
        SecurityModule.forRoot(
          securityOptions(
            { lists: [{ user: "u_1", action: "challenge" }] },
            async (req) =>
              await Promise.resolve({
                user: req.request.headers.get("x-user") ?? undefined,
              }),
            {
              challenge: challenges({
                provider: powChallenge({ secret: "p".repeat(32) }),
                secret: "c".repeat(32),
              }),
            },
          ),
        ),
        AuthModule.forRoot({ auth, warn: false }),
      ],
      signIn,
    );
    const ask = (accept: string) =>
      adapter.fetch(`${ORIGIN}/api/auth/sign-in/email`, {
        method: "POST",
        headers: {
          accept,
          "content-type": "application/json",
          origin: ORIGIN,
          "x-user": "u_1",
        },
        body: JSON.stringify({ email: nextEmail(), password: "x" }),
        remoteAddress: "203.0.113.30",
      });
    const problem = await ask("application/json");
    expect(problem.status).toBe(403);
    expect(problem.headers.get("content-type")).toStartWith(
      "application/problem+json",
    );
    const body = (await problem.json()) as {
      code: string;
      challenge: { provider: string };
    };
    expect([body.code, body.challenge.provider]).toEqual([
      "challenge_required",
      "pow",
    ]);
    const page = await ask("text/html");
    expect(page.status).toBe(403);
    expect(page.headers.get("content-type")).toStartWith("text/html");
    expect(page.headers.get("content-security-policy")).not.toBeNull();
  });

  it("asks for a CAPTCHA on better-auth's sign-in ahead of better-auth, from the header or the parsed body", async () => {
    const { auth, signIn, identify } = signInSetup();
    const { adapter } = await boot(
      [
        SecurityModule.forRoot(
          securityOptions(
            {
              captcha: {
                rules: [
                  { id: "sign-in", profile: "login", provider: "turnstile" },
                ],
              },
            },
            identify,
            {
              captcha: captchaProviders({
                turnstile: turnstile({
                  siteKey: "k",
                  secret: "s",
                  verifyUrl: fake.url("turnstile"),
                }),
              }),
            },
          ),
        ),
        AuthModule.forRoot({ auth, warn: false }),
      ],
      signIn,
    );
    const body = { email: nextEmail(), password: "not the password" };
    const refused = await post(adapter, "/sign-in/email", body);
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { code: string }).code).toBe(
      "captcha_required",
    );
    const passed = await adapter.fetch(`${ORIGIN}/api/auth/sign-in/email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
        "x-captcha-response": crypto.randomUUID(),
      },
      body: JSON.stringify(body),
      remoteAddress: "203.0.113.9",
    });
    // Past the CAPTCHA, better-auth answers the wrong password itself.
    expect(passed.status).toBe(401);
    // The body Nest's adapter parsed is read too, as on any Nest route: a
    // JSON captchaToken alone passes, and better-auth still reads the body.
    const inBody = await post(adapter, "/sign-in/email", {
      ...body,
      captchaToken: crypto.randomUUID(),
    });
    expect(inBody.status).toBe(401);
    // Negative control: a route of no CAPTCHA rule is not asked.
    expect(
      (
        await post(adapter, "/sign-up/email", {
          email: nextEmail(),
          password: PASSWORD,
          name: "Ada",
        })
      ).status,
    ).toBe(200);
  });

  it("boots with the self-test on, and AuthModule alone mounts as before", async () => {
    const { auth, signIn, identify } = signInSetup();
    const { adapter } = await boot(
      [
        SecurityModule.forRoot(
          securityOptions(PER_ACCOUNT, identify, { selfTest: true }),
        ),
        AuthModule.forRoot({ auth, warn: false }),
      ],
      signIn,
    );
    expect((await wrongPasswordThrice(adapter)).statuses).toEqual([
      401, 401, 429,
    ]);

    const alone = signInSetup();
    const { adapter: plain } = await boot(
      [AuthModule.forRoot({ auth: alone.auth, warn: false })],
      alone.signIn,
    );
    expect((await wrongPasswordThrice(plain)).statuses).toEqual([
      401, 401, 401,
    ]);
    expect(alone.seen).toEqual([]);
  });
});
