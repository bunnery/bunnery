/**
 * `AuthModule`'s `refusals` option: `"nest"` (the default) answers Nest's own
 * body, `"problem"` the Problem Details body of @bunnery/auth's
 * `requireSession()`, as `application/problem+json`, for a `401` and a `403`.
 * Exception filters still see the guard's `HttpException` either way.
 *
 * `reflect-metadata` is imported last per the import-sort rule. No top-level
 * `await`: it perturbs decorator metadata in other gateway test files.
 */
import type {
  ArgumentsHost,
  ExceptionFilter,
  INestApplication,
} from "@nestjs/common";
import type { BunResponse } from "@bunnery/common";
import type { AuthModuleOptions } from "../lib/auth";
import type { AppAuth } from "./authFixtures";
import { requireSession } from "@bunnery/auth";
import { BunRouter } from "@bunnery/common";
import {
  Catch,
  Controller,
  Get,
  Module,
  UnauthorizedException,
  UseFilters,
  UseGuards,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { afterAll, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib";
import { AuthGuard, AuthModule, RequireRoles } from "../lib/auth";
import { makeAuth, ORIGIN, signUp } from "./authFixtures";
import "reflect-metadata";

const auth = makeAuth();

@Controller("me")
@UseGuards(AuthGuard)
class MeController {
  @Get()
  me() {
    return { ok: true };
  }

  @Get("admin")
  @RequireRoles("admin")
  admin() {
    return { admin: true };
  }
}

/** What a filter of the application's own saw, by request. */
const caught: { name: string; body: unknown }[] = [];

/** An application's own filter for `401`s: it answers its own shape. */
@Catch(UnauthorizedException)
class OwnFilter implements ExceptionFilter {
  catch(exception: UnauthorizedException, host: ArgumentsHost) {
    caught.push({
      name: exception.constructor.name,
      body: exception.getResponse(),
    });
    host
      .switchToHttp()
      .getResponse<BunResponse>()
      .status(401)
      .json({ signIn: "/login" });
  }
}

@Controller("filtered")
@UseGuards(AuthGuard)
@UseFilters(OwnFilter)
class FilteredController {
  @Get()
  filtered() {
    return { ok: true };
  }
}

const apps: INestApplication[] = [];

afterAll(async () => {
  await Promise.all(apps.map((app) => app.close()));
});

/** An application with `AuthModule.forRoot({ auth, ...options })`, and its adapter. */
async function appWith(
  options: Partial<AuthModuleOptions<AppAuth>> = {},
): Promise<BunHttpAdapter> {
  @Module({
    imports: [AuthModule.forRoot({ auth, warn: false, ...options })],
    controllers: [MeController, FilteredController],
  })
  class AppModule {}
  const adapter = new BunHttpAdapter(0);
  const app = await NestFactory.create(AppModule, adapter, { logger: false });
  await app.init();
  apps.push(app);
  return adapter;
}

/** Status, Content-Type, Cache-Control and parsed body of `path`. */
async function refusalOf(
  adapter: BunHttpAdapter,
  path: string,
  cookie?: string,
): Promise<[number, string | null, string | null, unknown]> {
  const response = await adapter.fetch(`${ORIGIN}${path}`, {
    headers: cookie === undefined ? {} : { cookie },
  });
  return [
    response.status,
    response.headers.get("content-type"),
    response.headers.get("cache-control"),
    JSON.parse(await response.text()),
  ];
}

/** What @bunnery/auth's `requireSession()` itself answers for `path`'s refusal. */
async function requireSessionAnswer(
  options?: Parameters<typeof requireSession>[1],
  cookie?: string,
): Promise<[number, string | null, string | null, unknown]> {
  const router = new BunRouter();
  router.get("/x", requireSession(auth, options), (_req, res) => {
    res.json({ ok: true });
  });
  const response = await router.fetch(`${ORIGIN}/x`, {
    headers: cookie === undefined ? {} : { cookie },
  });
  return [
    response.status,
    response.headers.get("content-type"),
    response.headers.get("cache-control"),
    JSON.parse(await response.text()),
  ];
}

describe("AuthModule refusals", () => {
  it('by default ("nest"), refuses with Nest\'s own body, as before', async () => {
    const adapter = await appWith();
    const [status, type, , body] = await refusalOf(adapter, "/me");
    expect(status).toBe(401);
    expect(type).toStartWith("application/json");
    expect(body).toEqual({
      message: "A session is required.",
      error: "Unauthorized",
      statusCode: 401,
    });
    const nest = await appWith({ refusals: "nest" });
    expect(await refusalOf(nest, "/me")).toEqual(
      await refusalOf(adapter, "/me"),
    );
  });

  it('"problem" answers requireSession()\'s own 401 and 403: status, type, cache and body', async () => {
    const adapter = await appWith({ refusals: "problem" });
    const unauthorized = await refusalOf(adapter, "/me");
    expect(unauthorized).toEqual(await requireSessionAnswer());
    expect(unauthorized).toEqual([
      401,
      "application/problem+json; charset=utf-8",
      "no-store",
      {
        type: "urn:bun-auth:error:UNAUTHORIZED",
        title: "Unauthorized",
        status: 401,
        code: "UNAUTHORIZED",
        detail: "A session is required.",
      },
    ]);

    const { cookie } = await signUp(
      (url, init) => adapter.fetch(url, init),
      auth,
    );
    const forbidden = await refusalOf(adapter, "/me/admin", cookie);
    expect(forbidden).toEqual(
      await requireSessionAnswer({ roles: ["admin"] }, cookie),
    );
    expect(forbidden[0]).toBe(403);
    expect((forbidden[3] as { code: string }).code).toBe("FORBIDDEN");
    // And a session that passes still passes.
    expect(
      (await adapter.fetch(`${ORIGIN}/me`, { headers: { cookie } })).status,
    ).toBe(200);
  });

  it("an exception filter of the application's own still catches the refusal and answers its own shape", async () => {
    for (const refusals of ["nest", "problem"] as const) {
      caught.length = 0;
      const adapter = await appWith({ refusals });
      const response = await adapter.fetch(`${ORIGIN}/filtered`);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ signIn: "/login" });
      expect(response.headers.get("content-type")).toStartWith(
        "application/json",
      );
      expect(caught).toHaveLength(1);
      expect(caught[0].name).toBe("UnauthorizedException");
      if (refusals === "problem") {
        expect(caught[0].body).toEqual(
          (await requireSessionAnswer())[3] as object,
        );
      }
    }
  });

  it("refuses a value that is neither, from forRoot() and from forRootAsync()'s factory", async () => {
    @Module({
      imports: [
        AuthModule.forRoot({ auth, warn: false, refusals: "json" as never }),
      ],
    })
    class SyncModule {}
    await expect(
      NestFactory.create(SyncModule, new BunHttpAdapter(0), {
        logger: false,
        abortOnError: false,
      }),
    ).rejects.toThrow(
      'AuthModule.forRoot(): refusals must be "nest" or "problem"',
    );
    @Module({
      imports: [
        AuthModule.forRootAsync({
          useFactory: () => ({ auth, warn: false, refusals: "json" as never }),
        }),
      ],
    })
    class AsyncModule {}
    await expect(
      NestFactory.create(AsyncModule, new BunHttpAdapter(0), {
        logger: false,
        abortOnError: false,
      }),
    ).rejects.toThrow(
      'AuthModule.forRootAsync(): refusals must be "nest" or "problem"',
    );
  });

  it('forRootAsync() takes refusals: "problem" from its factory', async () => {
    @Module({
      imports: [
        AuthModule.forRootAsync({
          useFactory: () => ({ auth, warn: false, refusals: "problem" }),
        }),
      ],
      controllers: [MeController],
    })
    class AsyncModule {}
    const adapter = new BunHttpAdapter(0);
    const app = await NestFactory.create(AsyncModule, adapter, {
      logger: false,
    });
    await app.init();
    apps.push(app);
    expect(await refusalOf(adapter, "/me")).toEqual(
      await requireSessionAnswer(),
    );
  });
});
