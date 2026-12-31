/**
 * `AuthModule` and `SecurityModule` under `@nestjs/testing`:
 * `Test.createTestingModule().compile()` builds their providers before any
 * adapter exists, and `createNestApplication(adapter)` brings it. What they
 * register must still land ahead of Nest's body parsers, middleware and
 * routes, in the same order as under `NestFactory.create()`. The order is
 * read off the adapter's router, and shown by what answers: better-auth's
 * route over a Nest route on the same path, the security headers on a Nest
 * route, the early stage's refusal.
 */
import type { BunRequest, BunRouter } from "@bunnery/common";
import type {
  INestApplication,
  MiddlewareConsumer,
  NestModule,
} from "@nestjs/common";
import type { Route } from "@bunnery/common/lib/utils/route";
import { ConfigError } from "@bunnery/common";
import { Body, Controller, Get, Module, Post } from "@nestjs/common";
import { HttpAdapterHost, NestFactory } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import { afterEach, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { AuthModule } from "../lib/auth/index";
import { SecurityModule } from "../lib/security/index";
import {
  jsonPost,
  makeAuth,
  nextEmail,
  ORIGIN,
  PASSWORD,
} from "./authFixtures";
import "reflect-metadata";

/** Applications to close after each test. */
const apps: INestApplication[] = [];

afterEach(async () => {
  for (const app of apps.splice(0).reverse()) await app.close();
});

/** What the Nest middleware below saw, in order. */
const seen: string[] = [];

@Controller()
class AppController {
  /** Where better-auth's own route is: the mount must answer ahead of it. */
  @Get("api/auth/ok")
  shadowed() {
    return { nest: true };
  }

  @Get("hello")
  hello() {
    return { hello: true };
  }

  @Post("echo")
  echo(@Body() body: { said?: string }) {
    return body;
  }
}

/** The application under test: both modules, a controller, a Nest middleware. */
function appModule(
  imports: NonNullable<Parameters<typeof Module>[0]>["imports"],
): new () => NestModule {
  @Module({ imports, controllers: [AppController] })
  class AppModule implements NestModule {
    configure(consumer: MiddlewareConsumer): void {
      consumer
        .apply((req: BunRequest, _res: unknown, next: () => void) => {
          seen.push(`nest middleware ${req.path}`);
          next();
        })
        .forRoutes("*");
    }
  }
  return AppModule;
}

/** `AuthModule.forRoot()` and `SecurityModule.forRoot()`, quiet. */
const BOTH = () => [
  AuthModule.forRoot({ auth: makeAuth(), warn: false }),
  SecurityModule.forRoot({
    policy: { lists: [{ ip: "203.0.113.66", action: "block" }] },
    logger: () => {},
  }),
];

/** `forRootAsync()` of both, from factories. */
const BOTH_ASYNC = () => [
  AuthModule.forRootAsync({
    useFactory: async () => {
      await Bun.sleep(1);
      return { auth: makeAuth(), warn: false };
    },
  }),
  SecurityModule.forRootAsync({
    useFactory: async () => {
      await Bun.sleep(1);
      return {
        policy: { lists: [{ ip: "203.0.113.66", action: "block" }] },
        logger: () => {},
      };
    },
  }),
];

/** One line per layer of the adapter's router, in registration order. */
function layers(adapter: BunHttpAdapter): string[] {
  return adapter
    .getInstance<BunRouter>()
    .routes()
    .map(
      (route: Route) =>
        `${String(route.method ?? "*")} ${route.path ?? route.group ?? ""} ${route.callbacks
          .map((callback) => callback.name)
          .join(",")}`,
    );
}

/** An application of `module` from `Test.createTestingModule()`, initialised. */
async function testing(module: new () => unknown) {
  const adapter = new BunHttpAdapter();
  const moduleRef = await Test.createTestingModule({
    imports: [module],
  }).compile();
  const app = moduleRef.createNestApplication(adapter, { logger: false });
  apps.push(app);
  await app.init();
  return { app, adapter };
}

/** The same application from `NestFactory.create()`, initialised. */
async function real(module: new () => unknown) {
  const adapter = new BunHttpAdapter();
  const app = await NestFactory.create(module, adapter, {
    logger: false,
    abortOnError: false,
  });
  apps.push(app);
  await app.init();
  return { app, adapter };
}

/** Checks the order by what answers, and returns the router's layers. */
async function answersInOrder(adapter: BunHttpAdapter): Promise<string[]> {
  seen.length = 0;
  // better-auth's route, ahead of the controller's on the same path and of
  // Nest's middleware.
  const ok = await adapter.fetch(`${ORIGIN}/api/auth/ok`);
  expect(await ok.json()).toEqual({ ok: true });
  expect(seen).toEqual([]);
  // The head middleware's security headers, on a Nest route.
  const hello = await adapter.fetch(`${ORIGIN}/hello`);
  expect(await hello.json()).toEqual({ hello: true });
  expect(hello.headers.get("x-content-type-options")).toBe("nosniff");
  expect(seen).toEqual(["nest middleware /hello"]);
  // The early stage, before anything reads the body.
  const blocked = await adapter.fetch(`${ORIGIN}/echo`, {
    ...jsonPost({ said: "hi" }),
    remoteAddress: "203.0.113.66",
  });
  expect(blocked.status).toBe(403);
  // Nest's body parser still parses what reaches a Nest route, and
  // better-auth still reads its body whole.
  const echo = await adapter.fetch(`${ORIGIN}/echo`, jsonPost({ said: "hi" }));
  expect(await echo.json()).toEqual({ said: "hi" });
  const up = await adapter.fetch(
    `${ORIGIN}/api/auth/sign-up/email`,
    jsonPost({ email: nextEmail(), password: PASSWORD, name: "Ada" }),
  );
  expect(up.status).toBe(200);
  const order = layers(adapter);
  // Every layer the two modules registered comes before Nest's body parser
  // (`middlewareHandler`) and its routes.
  const parser = order.findIndex((line) => line.endsWith(" middlewareHandler"));
  const handshake = order.findIndex((line) => line.endsWith(" #handshake"));
  const mount = order.findIndex((line) => line.startsWith("* /api/auth "));
  const route = order.findIndex((line) => line.startsWith("GET /api/auth/ok"));
  expect(parser).toBeGreaterThan(-1);
  expect([handshake, mount].every((at) => at > -1 && at < parser)).toBe(true);
  expect(route).toBeGreaterThan(parser);
  return order;
}

describe("AuthModule and SecurityModule under Test.createTestingModule()", () => {
  it("compile, and register ahead of Nest's body parsers, middleware and routes, as under NestFactory.create()", async () => {
    const { adapter } = await testing(appModule(BOTH()));
    const inTesting = await answersInOrder(adapter);
    const { adapter: realAdapter } = await real(appModule(BOTH()));
    const inReal = await answersInOrder(realAdapter);
    expect(inTesting).toEqual(inReal);
  });

  it("do the same with forRootAsync()", async () => {
    const { adapter } = await testing(appModule(BOTH_ASYNC()));
    const inTesting = await answersInOrder(adapter);
    const { adapter: realAdapter } = await real(appModule(BOTH_ASYNC()));
    expect(inTesting).toEqual(await answersInOrder(realAdapter));
  });

  it("keep working with an adapter given to the testing module before it compiles", async () => {
    const adapter = new BunHttpAdapter();
    const host = new HttpAdapterHost();
    host.httpAdapter = adapter;
    const moduleRef = await Test.createTestingModule({
      imports: [appModule(BOTH())],
    })
      .overrideProvider(HttpAdapterHost)
      .useValue(host)
      .compile();
    const app = moduleRef.createNestApplication(adapter, { logger: false });
    apps.push(app);
    await app.init();
    await answersInOrder(adapter);
  });

  it("refuse, at init, a testing module never given an adapter", async () => {
    for (const [module, message] of [
      [
        AuthModule.forRoot({ auth: makeAuth(), warn: false }),
        "AuthModule.forRoot(): the application must be served by @bunnery/nest's BunHttpAdapter",
      ],
      [
        SecurityModule.forRoot({ policy: {}, logger: () => {} }),
        "SecurityModule needs @bunnery/nest's BunHttpAdapter as the application's HTTP adapter",
      ],
    ] as const) {
      @Module({ imports: [module] })
      class Bare {}
      const moduleRef = await Test.createTestingModule({
        imports: [Bare],
      }).compile();
      const failure = await moduleRef.init().then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(failure).toBeInstanceOf(ConfigError);
      expect(failure instanceof Error ? failure.message : "").toBe(message);
      // Nest 11's close() awaits the failed init() again and rejects with its
      // error; Nest 12's resolves. Either way nothing else may go wrong.
      const closed = await moduleRef.close().then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(closed === undefined || closed === failure).toBe(true);
    }
  });

  it("refuse, at init, a testing application on another adapter", async () => {
    const { ExpressAdapter } = await import("@nestjs/platform-express");
    @Module({
      imports: [AuthModule.forRoot({ auth: makeAuth(), warn: false })],
    })
    class OnExpress {}
    const moduleRef = await Test.createTestingModule({
      imports: [OnExpress],
    }).compile();
    const app = moduleRef.createNestApplication(new ExpressAdapter(), {
      logger: false,
    });
    const failure = await app.init().then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(ConfigError);
    expect(failure instanceof Error ? failure.message : "").toBe(
      "AuthModule.forRoot(): the application must be served by @bunnery/nest's BunHttpAdapter",
    );
    const closed = await app.close().then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(closed === undefined || closed === failure).toBe(true);
  });

  it("still refuse another adapter while NestFactory.create() builds the module", async () => {
    const { ExpressAdapter } = await import("@nestjs/platform-express");
    @Module({
      imports: [SecurityModule.forRoot({ policy: {}, logger: () => {} })],
    })
    class OnExpress {}
    const failure = await NestFactory.create(OnExpress, new ExpressAdapter(), {
      logger: false,
      abortOnError: false,
    }).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(ConfigError);
  });
});
