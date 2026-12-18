/**
 * `AuthModule`'s `encrypted` and `before` (bunnery/bunnery#1169): better-auth's
 * routes behind @bunnery/encryption's `encryptedRoute()`, which a guard such as
 * `@Encrypted()` cannot reach, since better-auth answers ahead of Nest's
 * guards. An encrypted sign-in signs in and sets the session; a plain one is
 * refused (`415 ENCRYPTION_REQUIRED`) with no cookie; a copy is refused
 * (`409 REPLAYED`) with a replay store. Without `EncryptionModule`,
 * `encrypted` does not start. The module's WebSocket handshake lookup runs
 * ahead of `before` and `encrypted`, and keeps working beside them.
 *
 * `reflect-metadata` is imported last per the import-sort rule. No top-level
 * `await`: it perturbs decorator metadata in other gateway test files.
 */
import type { AuthSession } from "@bunnery/auth";
import type {
  BunRequest,
  BunResponse,
  NextFunction,
  RouterHandler,
} from "@bunnery/common";
import type { Decryptor } from "@bunnery/encryption/server";
import type { DynamicModule, INestApplication } from "@nestjs/common";
import type { AppAuth } from "./authFixtures";
import { ConfigError } from "@bunnery/common";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import { Controller, Get, Module, UseGuards } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { SubscribeMessage, WebSocketGateway } from "@nestjs/websockets";
import { afterAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { BunHttpAdapter } from "../lib";
import { AuthGuard, AuthModule, CurrentUser } from "../lib/auth";
import { MessageEventTypes } from "../lib/BunWebSocketAdapter";
import type { EncryptionModuleSettings } from "../lib/encryption/encryption.interface";
import { DECRYPTOR, EncryptionModule } from "../lib/encryption";
import { makeAuth, nextEmail, ORIGIN, PASSWORD } from "./authFixtures";
import { KEYS } from "./encryptionFixtures";
import { connectWs } from "./helpers";
import "reflect-metadata";

// better-auth's scrypt hashing is CPU-bound.
setDefaultTimeout(30_000);

type AppSession = AuthSession<AppAuth>;

const { EVENT } = MessageEventTypes;

@Controller()
class AccountController {
  @Get("me")
  @UseGuards(AuthGuard)
  me(@CurrentUser() user: AppSession["user"]) {
    return { email: user.email };
  }
}

@WebSocketGateway({ path: "/live" })
@UseGuards(AuthGuard)
class LiveGateway {
  @SubscribeMessage("whoami")
  whoami(@CurrentUser() user: AppSession["user"]) {
    return { event: "whoami", data: { email: user.email } };
  }
}

/** The application's `EncryptionModule` with the tests' keys. */
function encryption(settings: EncryptionModuleSettings = {}): DynamicModule {
  return EncryptionModule.forRoot({ keys: KEYS.privateKey, ...settings });
}

/** A module importing `imports`, with the account controller and the gateway. */
function appModule(...imports: DynamicModule[]): new () => object {
  @Module({
    imports,
    controllers: [AccountController],
    providers: [LiveGateway],
  })
  class AppModule {}
  return AppModule;
}

const apps: INestApplication[] = [];
afterAll(async () => {
  await Promise.all(apps.map((app) => app.close()));
});

/** What the adapter's `fetch()` takes: Bun's `Request`, which the DOM's lacks members of in these types. */
type Input = Parameters<BunHttpAdapter["fetch"]>[0];

/** One answer, read. */
interface Answer {
  /** The status. */
  readonly status: number;
  /** Whether it was encrypted. */
  readonly encrypted: boolean;
  /** The body as JSON, `{}` for none. */
  readonly json: Record<string, unknown>;
  /** The `Set-Cookie` lines. */
  readonly setCookies: string[];
}

/** Reads `response`. */
async function read(response: Response, encrypted: boolean): Promise<Answer> {
  const raw = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = (JSON.parse(raw) ?? {}) as Record<string, unknown>;
  } catch {
    // An empty body.
  }
  return {
    status: response.status,
    encrypted,
    json,
    setCookies: response.headers.getSetCookie(),
  };
}

/** An application over `module`, initialised, and a browser for it. */
async function start(module: new () => object) {
  const adapter = new BunHttpAdapter(0);
  const app = await NestFactory.create(module, adapter, {
    logger: false,
    abortOnError: false,
  });
  apps.push(app);
  app.useWebSocketAdapter(adapter.webSocketAdapter);
  await app.init();
  const sent: { url: string; copy: () => Input }[] = [];
  const secureFetch = encryptedFetch(
    createEncryptor({ publicKeys: KEYS.publicKey }),
    {
      fetch: async (request) => {
        const kept = request.clone();
        sent.push({ url: request.url, copy: () => kept.clone() as Input });
        return await adapter.fetch(request as Input);
      },
    },
  );
  const init = (body: unknown, cookie = "") => ({
    method: "POST",
    headers: {
      origin: ORIGIN,
      "content-type": "application/json",
      ...(cookie === "" ? {} : { cookie }),
    },
    body: JSON.stringify(body),
  });
  return {
    app,
    adapter,
    sent,
    /** An encrypted `POST` to better-auth. */
    secure: async (path: string, body: unknown): Promise<Answer> => {
      const response = await secureFetch(
        `${ORIGIN}/api/auth${path}`,
        init(body),
      );
      return await read(response, response.encrypted);
    },
    /** The same in plain text. */
    plain: async (path: string, body: unknown): Promise<Answer> =>
      await read(
        await adapter.fetch(`${ORIGIN}/api/auth${path}`, init(body)),
        false,
      ),
    /** A copy of an encrypted request sent before. */
    again: async (copy: () => Input): Promise<Answer> =>
      await read(await adapter.fetch(copy()), false),
  };
}

type Started = Awaited<ReturnType<typeof start>>;

/** Signs a user up encrypted, then in: the sign-in's answer and the e-mail. */
async function signUpAndIn(started: Started) {
  const email = nextEmail();
  const up = await started.secure("/sign-up/email", {
    email,
    password: PASSWORD,
    name: "Ann",
  });
  expect([up.status, up.encrypted]).toEqual([200, true]);
  const signIn = await started.secure("/sign-in/email", {
    email,
    password: PASSWORD,
  });
  return { email, signIn };
}

/** The cookie header of `answer`'s `Set-Cookie`s. */
function cookieOf(answer: Answer): string {
  return answer.setCookies.map((line) => line.split(";")[0]).join("; ");
}

/** What every encrypted application must do: sign in encrypted, refuse plain (415), refuse a copy (409). */
async function expectEncryptedSignIn(started: Started) {
  const { email, signIn } = await signUpAndIn(started);
  expect([signIn.status, signIn.encrypted]).toEqual([200, true]);
  expect(signIn.setCookies.join("\n")).toContain("better-auth.session_token=");
  // The session reaches Nest's guard.
  const me = await started.adapter.fetch(`${ORIGIN}/me`, {
    headers: { cookie: cookieOf(signIn) },
  });
  expect([me.status, await me.json()]).toEqual([200, { email }]);

  const plain = await started.plain("/sign-in/email", {
    email,
    password: PASSWORD,
  });
  expect([plain.status, plain.json.code]).toEqual([415, "ENCRYPTION_REQUIRED"]);
  expect(plain.setCookies).toEqual([]);

  const copy = await started.again(
    started.sent.find(({ url }) => url.endsWith("/sign-in/email"))!.copy,
  );
  expect([copy.status, copy.json.code]).toEqual([409, "REPLAYED"]);
  expect(copy.setCookies).toEqual([]);
}

describe("AuthModule's encrypted", () => {
  it("encrypted: true takes EncryptionModule's defaults (its replay store here)", async () => {
    const started = await start(
      appModule(
        encryption({ replay: { store: memoryReplayStore() } }),
        AuthModule.forRoot({ auth: makeAuth(), warn: false, encrypted: true }),
      ),
    );
    await expectEncryptedSignIn(started);
  });

  it("negative control: without encrypted, the plain sign-in signs in", async () => {
    const started = await start(
      appModule(
        encryption(),
        AuthModule.forRoot({ auth: makeAuth(), warn: false }),
      ),
    );
    const email = nextEmail();
    await started.plain("/sign-up/email", {
      email,
      password: PASSWORD,
      name: "A",
    });
    const plain = await started.plain("/sign-in/email", {
      email,
      password: PASSWORD,
    });
    expect(plain.status).toBe(200);
  });

  it("an options object goes over the module's: replay here, and replay: false turns the module's off", async () => {
    const withReplay = await start(
      appModule(
        encryption(),
        AuthModule.forRoot({
          auth: makeAuth(),
          warn: false,
          encrypted: { replay: { store: memoryReplayStore() } },
        }),
      ),
    );
    await expectEncryptedSignIn(withReplay);

    const without = await start(
      appModule(
        encryption({ replay: { store: memoryReplayStore() } }),
        AuthModule.forRoot({
          auth: makeAuth(),
          warn: false,
          encrypted: { replay: false },
        }),
      ),
    );
    const { signIn } = await signUpAndIn(without);
    expect(signIn.status).toBe(200);
    const copy = await without.again(without.sent.at(-1)!.copy);
    expect(copy.status).toBe(200);
  });

  it("forRootAsync({ encrypted: true }) does the same", async () => {
    const started = await start(
      appModule(
        encryption({ replay: { store: memoryReplayStore() } }),
        AuthModule.forRootAsync({
          useFactory: () => ({ auth: makeAuth(), warn: false }),
          encrypted: true,
        }),
      ),
    );
    await expectEncryptedSignIn(started);
  });

  it("does not start without EncryptionModule, for forRoot and forRootAsync", async () => {
    for (const [module, where] of [
      [
        AuthModule.forRoot({ auth: makeAuth(), warn: false, encrypted: true }),
        "AuthModule.forRoot()",
      ],
      [
        AuthModule.forRootAsync({
          useFactory: () => ({ auth: makeAuth(), warn: false }),
          encrypted: true,
        }),
        "AuthModule.forRootAsync()",
      ],
    ] as const) {
      const failed = await NestFactory.create(
        appModule(module),
        new BunHttpAdapter(0),
        { logger: false, abortOnError: false },
      ).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(failed).toBeInstanceOf(ConfigError);
      expect((failed as Error).message).toBe(
        `${where}: encrypted needs the application's EncryptionModule: import EncryptionModule.forRoot({ keys }) (global by default), or put it in forRootAsync()'s imports`,
      );
    }
  });

  it("refuses an encrypted that is neither true nor options, one with socketPath, and one given by the factory", async () => {
    const attempts: [DynamicModule, string][] = [
      [
        AuthModule.forRoot({
          auth: makeAuth(),
          encrypted: "yes" as unknown as true,
        }),
        "AuthModule.forRoot(): encrypted must be true or the options of @Encrypted()",
      ],
      [
        AuthModule.forRoot({
          auth: makeAuth(),
          encrypted: { socketPath: () => "/" } as never,
        }),
        "AuthModule.forRoot(): encrypted: socketPath is for gateways; a route has path",
      ],
      [
        AuthModule.forRootAsync({
          useFactory: () =>
            ({ auth: makeAuth(), encrypted: true }) as unknown as {
              auth: AppAuth;
            },
        }),
        "AuthModule.forRootAsync(): give encrypted to forRootAsync() itself, not from its factory",
      ],
      [
        AuthModule.forRoot({
          auth: makeAuth(),
          before: encryptedRoute as unknown as RouterHandler[],
        }),
        "AuthModule.forRoot(): before must be an array of middleware functions",
      ],
    ];
    for (const [module, message] of attempts) {
      const failed = await NestFactory.create(
        appModule(encryption(), module),
        new BunHttpAdapter(0),
        { logger: false, abortOnError: false },
      ).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(failed).toBeInstanceOf(ConfigError);
      expect((failed as Error).message).toBe(message);
    }
  });
});

describe("AuthModule's before", () => {
  it("forRootAsync's factory injects DECRYPTOR and returns encryptedRoute() in before", async () => {
    const started = await start(
      appModule(
        encryption(),
        AuthModule.forRootAsync({
          inject: [DECRYPTOR],
          useFactory: (decryptor: Decryptor) => ({
            auth: makeAuth(),
            warn: false,
            before: [
              encryptedRoute(decryptor, {
                replay: { store: memoryReplayStore() },
              }),
            ],
          }),
        }),
      ),
    );
    await expectEncryptedSignIn(started);
  });

  it("runs before's handlers ahead of encrypted's, on the base path only", async () => {
    const seen: string[] = [];
    const spy = (req: BunRequest, _res: BunResponse, next: NextFunction) => {
      seen.push(`${req.path} ${req.getHeader("content-type")}`);
      next();
    };
    const started = await start(
      appModule(
        encryption(),
        AuthModule.forRoot({
          auth: makeAuth(),
          warn: false,
          before: [spy],
          encrypted: true,
        }),
      ),
    );
    await signUpAndIn(started);
    await started.adapter.fetch(`${ORIGIN}/me`);
    // Still encrypted when it ran; never on the app's own route.
    expect(seen).toEqual([
      "/api/auth/sign-up/email application/vnd.bunnery.encrypted",
      "/api/auth/sign-in/email application/vnd.bunnery.encrypted",
    ]);
  });
});

describe("the WebSocket handshake beside before and encrypted", () => {
  /** An application with `encrypted` and a `before` that records what reaches it. */
  async function startWithSpy() {
    const reached: { path: string; user: string | null }[] = [];
    const spy = (req: BunRequest, res: BunResponse, next: NextFunction) => {
      const user = (req as BunRequest & { user?: { email?: string } | null })
        .user;
      reached.push({ path: req.path, user: user?.email ?? null });
      if (req.headersObj.get("upgrade") === "websocket")
        res.status(204).send("");
      else next();
    };
    const started = await start(
      appModule(
        encryption(),
        AuthModule.forRoot({
          auth: makeAuth(),
          warn: false,
          before: [spy],
          encrypted: true,
        }),
      ),
    );
    return { ...started, reached };
  }

  it("a gateway's client still gets its session from the handshake, and before does not see the upgrade", async () => {
    const started = await startWithSpy();
    const { email, signIn } = await signUpAndIn(started);
    started.reached.length = 0;
    await started.app.listen(0);
    const client = await connectWs(
      `ws://127.0.0.1:${started.adapter.listeningPort}/live`,
      2000,
      { cookie: cookieOf(signIn) },
    );
    client.send({ type: EVENT, namespace: "/", data: ["whoami", {}] });
    const frames = () =>
      client.received
        .map((raw) => JSON.parse(raw) as { data?: unknown[] })
        .filter(
          ({ data }) => data?.[0] === "whoami" || data?.[0] === "exception",
        );
    const deadline = Date.now() + 2000;
    while (frames().length === 0 && Date.now() < deadline) await Bun.sleep(5);
    expect(frames().map(({ data }) => data)).toEqual([["whoami", { email }]]);
    await client.close();
    expect(started.reached).toEqual([]);
  });

  it("the handshake lookup runs first: an upgrade under the base path reaches before with its session already looked up", async () => {
    const started = await startWithSpy();
    const { email, signIn } = await signUpAndIn(started);
    started.reached.length = 0;
    const response = await started.adapter.fetch(`${ORIGIN}/api/auth/live`, {
      headers: {
        cookie: cookieOf(signIn),
        connection: "Upgrade",
        upgrade: "websocket",
      },
    });
    expect(response.status).toBe(204);
    expect(started.reached).toEqual([{ path: "/api/auth/live", user: email }]);
  });
});
