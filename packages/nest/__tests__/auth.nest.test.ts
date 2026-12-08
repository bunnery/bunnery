/**
 * `@kingsleyweb/bun-nest/auth` over HTTP (bun-auth plan §6, PR-A2): a real
 * Nest application on bun-nest's adapter, with a real `betterAuth()` mounted
 * by `AuthModule.forRoot()`. Sign-up through the mounted handler, then
 * `AuthGuard` (`401`, `403`, `200`), `@RequireRoles()`, `@AllowAnonymous()`,
 * `@Session()`, `@CurrentUser()`, `@InjectAuth()` and `AUTH`, per controller
 * and as `APP_GUARD`.
 *
 * `reflect-metadata` is imported last per the import-sort rule. No top-level
 * `await`: it perturbs decorator metadata in other gateway test files.
 */
import type { AuthSession } from "@kingsleyweb/bun-auth";
import type { INestApplication } from "@nestjs/common";
import type { AppAuth } from "./authFixtures";
import { ConfigError } from "@kingsleyweb/bun-common";
import {
  Controller,
  Get,
  Inject,
  Injectable,
  Module,
  UseGuards,
} from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import { ExpressAdapter } from "@nestjs/platform-express";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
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
import { makeAuth, ORIGIN, setRole, signUp } from "./authFixtures";
import "reflect-metadata";

type AppSession = AuthSession<AppAuth>;

/** The instance every app here is built on, so `@InjectAuth()` can be compared with it. */
const auth = makeAuth();

@Controller("me")
@UseGuards(AuthGuard)
class MeController {
  constructor(
    /** The instance `AuthModule` provides. */
    @InjectAuth() private readonly injected: AppAuth,
  ) {}

  @Get()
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

  @Get("injected")
  injectedAuth() {
    return { same: this.injected === auth };
  }
}

@Controller("staff")
@UseGuards(AuthGuard)
@RequireRoles("staff", "admin")
class StaffController {
  @Get()
  staff() {
    return { staff: true };
  }

  @Get("admins")
  @RequireRoles("admin")
  admins() {
    return { admins: true };
  }
}

@Controller("unguarded")
class UnguardedController {
  @Get()
  unguarded(@CurrentUser() user: AppSession["user"] | null) {
    return { email: user?.email ?? null };
  }
}

/** A provider in a module that does not import `AuthModule`, reading `AUTH`. */
@Injectable()
class Reader {
  constructor(
    /** The instance, through the token itself. */
    @Inject(AUTH) readonly auth: AppAuth,
  ) {}
}

@Module({ providers: [Reader], exports: [Reader] })
class FeatureModule {}

@Module({
  imports: [AuthModule.forRoot({ auth, warn: false }), FeatureModule],
  controllers: [MeController, StaffController, UnguardedController],
})
class AppModule {}

const apps: INestApplication[] = [];
let adapter: BunHttpAdapter;
let app: INestApplication;

beforeAll(async () => {
  adapter = new BunHttpAdapter(0);
  app = await NestFactory.create(AppModule, adapter, { logger: false });
  await app.init();
  apps.push(app);
});

afterAll(async () => {
  await Promise.all(apps.map((each) => each.close()));
});

/** A `GET` through the adapter, with `cookie` when given. */
function get(
  on: BunHttpAdapter,
  path: string,
  cookie?: string,
): Promise<Response> {
  return on.fetch(`${ORIGIN}${path}`, {
    headers: cookie === undefined ? {} : { cookie },
  });
}

/** Status and JSON body of a response. */
async function answer(response: Response): Promise<[number, unknown]> {
  return [response.status, await response.json()];
}

describe("AuthModule.forRoot()", () => {
  it("mounts better-auth: sign-up through the adapter sets a session", async () => {
    const { cookie, email } = await signUp(
      (url, init) => adapter.fetch(url, init),
      auth,
    );
    expect(cookie).toContain("better-auth.session_token=");
    expect(await answer(await get(adapter, "/me", cookie))).toEqual([
      200,
      { email, sameUser: true },
    ]);
  });

  it("provides the instance as AUTH and through @InjectAuth(), in every module (global)", async () => {
    const { cookie } = await signUp(
      (url, init) => adapter.fetch(url, init),
      auth,
    );
    expect(await answer(await get(adapter, "/me/injected", cookie))).toEqual([
      200,
      { same: true },
    ]);
    expect(app.get(Reader).auth).toBe(auth);
  });

  it("with global: false, a module that does not import it cannot inject AUTH (the control)", async () => {
    @Module({
      imports: [
        AuthModule.forRoot({ auth, global: false, warn: false }),
        FeatureModule,
      ],
    })
    class LocalModule {}
    await expect(
      NestFactory.create(LocalModule, new BunHttpAdapter(0), {
        logger: false,
        abortOnError: false,
      }),
    ).rejects.toThrow(/Reader/);
  });

  it("refuses an application not served by BunHttpAdapter, and a value that is not an instance", async () => {
    @Module({ imports: [AuthModule.forRoot({ auth, warn: false })] })
    class ExpressModule {}
    await expect(
      NestFactory.create(ExpressModule, new ExpressAdapter(), {
        logger: false,
        abortOnError: false,
      }),
    ).rejects.toBeInstanceOf(ConfigError);

    @Module({
      imports: [
        AuthModule.forRoot({ auth: {} as unknown as AppAuth, warn: false }),
      ],
    })
    class NotAuthModule {}
    await expect(
      NestFactory.create(NotAuthModule, new BunHttpAdapter(0), {
        logger: false,
        abortOnError: false,
      }),
    ).rejects.toThrow(/betterAuth/);
  });
});

describe("AuthGuard on a controller", () => {
  it("answers 401 without a session, 200 with one", async () => {
    expect(await answer(await get(adapter, "/me"))).toEqual([
      401,
      {
        statusCode: 401,
        message: "A session is required.",
        error: "Unauthorized",
      },
    ]);
    const { cookie, email } = await signUp(
      (url, init) => adapter.fetch(url, init),
      auth,
    );
    expect(await answer(await get(adapter, "/me", cookie))).toEqual([
      200,
      { email, sameUser: true },
    ]);
    // A cookie that names no session is no session.
    expect(
      (await get(adapter, "/me", "better-auth.session_token=forged.x")).status,
    ).toBe(401);
  });

  it("@RequireRoles(): 401 without a session, 403 without the role, 200 with it", async () => {
    const { cookie, userId } = await signUp(
      (url, init) => adapter.fetch(url, init),
      auth,
    );
    expect((await get(adapter, "/me/admin")).status).toBe(401);
    expect(await answer(await get(adapter, "/me/admin", cookie))).toEqual([
      403,
      {
        statusCode: 403,
        message: "The signed-in user does not have a role this route requires.",
        error: "Forbidden",
      },
    ]);
    await setRole(auth, userId, "user,admin");
    expect(await answer(await get(adapter, "/me/admin", cookie))).toEqual([
      200,
      { admin: true },
    ]);
  });

  it("a controller's roles, and a handler's that override them", async () => {
    const { cookie, userId } = await signUp(
      (url, init) => adapter.fetch(url, init),
      auth,
    );
    expect((await get(adapter, "/staff", cookie)).status).toBe(403);
    await setRole(auth, userId, "staff");
    expect((await get(adapter, "/staff", cookie)).status).toBe(200);
    // The handler's @RequireRoles("admin") wins over the controller's.
    expect((await get(adapter, "/staff/admins", cookie)).status).toBe(403);
    await setRole(auth, userId, "admin");
    expect((await get(adapter, "/staff/admins", cookie)).status).toBe(200);
  });

  it("@AllowAnonymous(): through without a session, the user still read with one", async () => {
    expect(await answer(await get(adapter, "/me/open"))).toEqual([
      200,
      { email: null },
    ]);
    const { cookie, email } = await signUp(
      (url, init) => adapter.fetch(url, init),
      auth,
    );
    expect(await answer(await get(adapter, "/me/open", cookie))).toEqual([
      200,
      { email },
    ]);
  });

  it("looks the session up once per request, for the guard and both decorators", async () => {
    const { cookie } = await signUp(
      (url, init) => adapter.fetch(url, init),
      auth,
    );
    const original = auth.api.getSession;
    let lookups = 0;
    (auth.api as { getSession: unknown }).getSession = (
      ...args: Parameters<typeof original>
    ) => {
      lookups += 1;
      return original(...args);
    };
    try {
      expect((await get(adapter, "/me", cookie)).status).toBe(200);
      expect(lookups).toBe(1);
    } finally {
      (auth.api as { getSession: unknown }).getSession = original;
    }
  });

  it("@CurrentUser() without AuthGuard is a 500, not a silent null (the control)", async () => {
    const { cookie } = await signUp(
      (url, init) => adapter.fetch(url, init),
      auth,
    );
    expect((await get(adapter, "/unguarded", cookie)).status).toBe(500);
  });
});

describe("AuthGuard as APP_GUARD", () => {
  @Controller()
  class GlobalController {
    @Get("private")
    private(@CurrentUser() user: AppSession["user"]) {
      return { email: user.email };
    }

    @Get("public")
    @AllowAnonymous()
    public(@CurrentUser() user: AppSession["user"] | null) {
      return { email: user?.email ?? null };
    }
  }

  @Module({
    imports: [AuthModule.forRoot({ auth, warn: false })],
    controllers: [GlobalController],
    providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
  })
  class GlobalModule {}

  let global: BunHttpAdapter;
  beforeAll(async () => {
    global = new BunHttpAdapter(0);
    const globalApp = await NestFactory.create(GlobalModule, global, {
      logger: false,
    });
    await globalApp.init();
    apps.push(globalApp);
  });

  it("guards every route, better-auth's own excepted, and @AllowAnonymous() opens one", async () => {
    expect((await get(global, "/private")).status).toBe(401);
    expect(await answer(await get(global, "/public"))).toEqual([
      200,
      { email: null },
    ]);
    // better-auth's routes answer before Nest's guards: sign-up works.
    const { cookie, email } = await signUp(
      (url, init) => global.fetch(url, init),
      auth,
    );
    expect(await answer(await get(global, "/private", cookie))).toEqual([
      200,
      { email },
    ]);
    expect(await answer(await get(global, "/public", cookie))).toEqual([
      200,
      { email },
    ]);
  });
});

describe("@RequireRoles()", () => {
  it("refuses no role or an empty one when it is applied", () => {
    expect(() => RequireRoles()).toThrow(TypeError);
    expect(() => RequireRoles("admin", "")).toThrow(TypeError);
  });
});
