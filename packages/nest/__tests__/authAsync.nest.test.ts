/**
 * `AuthModule.forRootAsync()` (kingsloob1/bun-node#972): the `betterAuth()`
 * instance built from the application's own providers. Everything
 * `forRoot()` gives works with it: the mount ahead of Nest's body parsers
 * and routes, `AuthGuard` and the decorators, `@InjectAuth()`, the session
 * of a WebSocket handshake, global or not; each application has its own
 * instance, and what it was built from is closed by Nest's shutdown.
 *
 * `reflect-metadata` is imported last per the import-sort rule. No top-level
 * `await`: it perturbs decorator metadata in other gateway test files.
 */
import type { AuthSession } from "@kingsleyweb/bun-auth";
import type { INestApplication, OnModuleDestroy } from "@nestjs/common";
import type { AuthModuleAsyncOptions } from "../lib/auth";
import type { AppAuth } from "./authFixtures";
import { ConfigError } from "@kingsleyweb/bun-common";
import {
  Controller,
  Get,
  Injectable,
  Module,
  Scope,
  UseGuards,
} from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import { SubscribeMessage, WebSocketGateway } from "@nestjs/websockets";
import { afterAll, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib";
import {
  AllowAnonymous,
  AUTH,
  AuthGuard,
  AuthModule,
  CurrentUser,
  InjectAuth,
  RequireRoles,
  Session,
} from "../lib/auth";
import { MessageEventTypes } from "../lib/BunWebSocketAdapter";
import { makeAuth, ORIGIN, setRole, signUp } from "./authFixtures";
import { connectWs } from "./helpers";
import "reflect-metadata";

type AppSession = AuthSession<AppAuth>;

const { EVENT } = MessageEventTypes;

/** A provider the instance is built from, with a connection of its own. */
@Injectable()
class Database implements OnModuleDestroy {
  /** Whether Nest's shutdown closed it. */
  closed = false;

  /** The instance on this database. */
  connect(): AppAuth {
    return makeAuth();
  }

  onModuleDestroy(): void {
    this.closed = true;
  }
}

@Module({ providers: [Database], exports: [Database] })
class DatabaseModule {}

@Controller()
class AccountController {
  constructor(
    /** The instance `AuthModule` provides. */
    @InjectAuth() readonly auth: AppAuth,
  ) {}

  @Get("me")
  me(@CurrentUser() user: AppSession["user"], @Session() found: AppSession) {
    return { email: user.email, sameUser: found.session.userId === user.id };
  }

  @Get("admin")
  @RequireRoles("admin")
  admin() {
    return { admin: true };
  }

  @Get("open")
  @AllowAnonymous()
  open(@CurrentUser() user: AppSession["user"] | null) {
    return { email: user?.email ?? null };
  }

  /** Where better-auth's own route is: the mount must answer ahead of it. */
  @Get("api/auth/ok")
  @AllowAnonymous()
  shadowed() {
    return { nest: true };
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

/** The options most cases use: the instance from the injected database. */
const FROM_DATABASE: AuthModuleAsyncOptions = {
  imports: [DatabaseModule],
  inject: [Database],
  useFactory: async (database: Database) => {
    await Bun.sleep(1);
    return { auth: database.connect(), warn: false };
  },
};

@Module({
  imports: [AuthModule.forRootAsync(FROM_DATABASE)],
  controllers: [AccountController],
  providers: [LiveGateway, { provide: APP_GUARD, useClass: AuthGuard }],
})
class AppModule {}

const apps: INestApplication[] = [];
afterAll(async () => {
  await Promise.all(apps.map((app) => app.close()));
});

/** An application over `module`, initialised. */
async function start(module: new () => unknown) {
  const adapter = new BunHttpAdapter(0);
  const app = await NestFactory.create(module, adapter, {
    logger: false,
    abortOnError: false,
  });
  app.useWebSocketAdapter(adapter.webSocketAdapter);
  await app.init();
  apps.push(app);
  const fetch = (url: string, init?: RequestInit) => adapter.fetch(url, init);
  const get = (path: string, cookie?: string) =>
    fetch(`${ORIGIN}${path}`, {
      headers: cookie === undefined ? {} : { cookie },
    });
  return { app, adapter, fetch, get };
}

describe("AuthModule.forRootAsync()", () => {
  it("mounts the built instance ahead of Nest, and the guard and decorators use it", async () => {
    const { app, fetch, get } = await start(AppModule);
    const auth = app.get<AppAuth>(AUTH);
    expect(app.get(AccountController).auth).toBe(auth);

    // better-auth's route, not the controller's on the same path.
    expect(await (await get("/api/auth/ok")).json()).toEqual({ ok: true });
    expect((await get("/me")).status).toBe(401);
    expect(await (await get("/open")).json()).toEqual({ email: null });

    const { cookie, email, userId } = await signUp(fetch, auth);
    expect(await (await get("/me", cookie)).json()).toEqual({
      email,
      sameUser: true,
    });
    expect((await get("/admin", cookie)).status).toBe(403);
    await setRole(auth, userId, "admin");
    expect((await get("/admin", cookie)).status).toBe(200);
  });

  it("looks up the session of a WebSocket handshake", async () => {
    const { app, adapter, fetch } = await start(AppModule);
    const { cookie, email } = await signUp(fetch, app.get<AppAuth>(AUTH));
    await app.listen(0);
    const client = await connectWs(
      `ws://127.0.0.1:${adapter.listeningPort}/live`,
      2000,
      { cookie },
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
  });

  it("gives each application its own instance, and Nest's shutdown closes what it was built from", async () => {
    const first = await start(AppModule);
    const second = await start(AppModule);
    const firstAuth = first.app.get<AppAuth>(AUTH);
    expect(second.app.get<AppAuth>(AUTH)).not.toBe(firstAuth);
    const { cookie } = await signUp(first.fetch, firstAuth);
    expect((await first.get("/me", cookie)).status).toBe(200);
    expect((await second.get("/me", cookie)).status).toBe(401);

    const database = first.app.get(Database, { strict: false });
    expect(database.closed).toBe(false);
    await first.app.close();
    expect(database.closed).toBe(true);
    // The other application's is its own, and still serves.
    expect(second.app.get(Database, { strict: false }).closed).toBe(false);
    expect((await second.get("/me")).status).toBe(401);
  });

  it("is global unless global: false", async () => {
    @Injectable()
    class Reader {
      constructor(
        /** The instance, in a module that does not import `AuthModule`. */
        @InjectAuth() readonly auth: AppAuth,
      ) {}
    }
    @Module({ providers: [Reader] })
    class FeatureModule {}

    @Module({
      imports: [AuthModule.forRootAsync(FROM_DATABASE), FeatureModule],
    })
    class GlobalModule {}
    const { app } = await start(GlobalModule);
    expect(app.get(Reader, { strict: false }).auth).toBe(app.get(AUTH));

    @Module({
      imports: [
        AuthModule.forRootAsync({ ...FROM_DATABASE, global: false }),
        FeatureModule,
      ],
    })
    class LocalModule {}
    await expect(start(LocalModule)).rejects.toThrow(/Reader/);
  });

  it("fails the start-up when the factory throws or answers no instance, naming forRootAsync", async () => {
    const started = (useFactory: AuthModuleAsyncOptions["useFactory"]) => {
      @Module({ imports: [AuthModule.forRootAsync({ useFactory })] })
      class FailingModule {}
      return start(FailingModule);
    };
    await expect(
      started(() => Promise.reject(new Error("no database"))),
    ).rejects.toThrow("no database");
    for (const answer of [undefined, {}]) {
      const refused = started(() => answer as never);
      await expect(refused).rejects.toBeInstanceOf(ConfigError);
      await expect(refused).rejects.toThrow(/forRootAsync\(\).*betterAuth/);
    }
  });

  it("refuses a request-scoped provider, and takes a transient one", async () => {
    const withScope = (scope: Scope) => {
      @Injectable({ scope })
      class Scoped {}
      @Module({ providers: [Scoped], exports: [Scoped] })
      class ScopedModule {}
      @Module({
        imports: [
          AuthModule.forRootAsync({
            imports: [ScopedModule],
            inject: [Scoped],
            useFactory: () => ({ auth: makeAuth(), warn: false }),
          }),
        ],
      })
      class RootModule {}
      return start(RootModule);
    };
    // Nest would build the instance per request, so nothing would be mounted.
    await expect(withScope(Scope.REQUEST)).rejects.toThrow(/request-scoped/);
    const { get } = await withScope(Scope.TRANSIENT);
    expect((await get("/api/auth/ok")).status).toBe(200);
  });
});
