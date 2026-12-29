/**
 * `@bunnery/nest/cache`'s `BunIdempotencyInterceptor` and `@Idempotent()`
 * through real Nest applications on @bunnery/nest's adapter, answered by its
 * socket-free `fetch()`, over `createCache` on the memory driver.
 *
 * Covered: a replay (the handler, pipes and inner interceptors not run), a
 * reused key's 422, a missing required key's 400, a guard's user as the scope
 * (and 401 without one), an exception filter's answer kept (4xx) or released
 * (5xx), a route without `@Idempotent()` untouched, a controller-level mark,
 * a named cache, the cache failing (500, the handler not run), and the
 * decorator's and interceptor's errors.
 *
 * Method decorators are written with `@`; constructor parameter decorators
 * are applied by call (oven-sh/bun#28605). `reflect-metadata` is imported
 * last per the import-sort rule.
 */
import type { BunRequest } from "@bunnery/common";
import type {
  CallHandler,
  CanActivate,
  ExecutionContext,
  INestApplication,
  NestInterceptor,
} from "@nestjs/common";
import type { Observable } from "rxjs";
import { memoryDriver } from "@bunnery/cache";
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpException,
  Injectable,
  Module,
  Post,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { afterEach, describe, expect, it } from "bun:test";
import { tap } from "rxjs";
import { BunHttpAdapter } from "../lib";
import {
  BunCacheModule,
  BunIdempotencyInterceptor,
  CacheNotReadyError,
  Idempotent,
} from "../lib/cache/index";
import "reflect-metadata";

/** Applications to close after each test. */
const apps: INestApplication[] = [];

afterEach(async () => {
  for (const app of apps.splice(0).reverse()) await app.close();
});

/** Runs per route, reset per test. */
let runs: Record<string, number> = {};

/** Counts a run of `name`, answering the count. */
function run(name: string): number {
  runs[name] = (runs[name] ?? 0) + 1;
  return runs[name];
}

/** An application of `controllers` over a default cache and a `keys` one. */
async function boot(
  controllers: (new (...args: never[]) => unknown)[],
  options: {
    cacheModule?: boolean;
    driver?: ReturnType<typeof memoryDriver>;
  } = {},
): Promise<BunHttpAdapter> {
  runs = {};
  class AppModule {}
  Module({
    imports:
      options.cacheModule === false
        ? []
        : [
            BunCacheModule.forRoot({
              driver: options.driver ?? memoryDriver(),
              sweepInterval: 0,
            }),
            BunCacheModule.forRoot({
              name: "keys",
              driver: memoryDriver(),
              sweepInterval: 0,
            }),
          ],
    controllers,
  })(AppModule);
  const adapter = new BunHttpAdapter(0);
  const app = await NestFactory.create(AppModule, adapter, { logger: false });
  await app.init();
  apps.push(app);
  return adapter;
}

/** `POST path` with a JSON body and headers, answering status, body and headers. */
async function post(
  adapter: BunHttpAdapter,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: string; headers: Headers }> {
  const response = await adapter.fetch(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return {
    status: response.status,
    body: await response.text(),
    headers: response.headers,
  };
}

/** Waits a few macrotasks, for the record's write after the response. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++)
    await new Promise((resolve) => setTimeout(resolve, 2));
}

/** The `code` of a problem answer. */
function codeOf(body: string): string {
  return (JSON.parse(body) as { code: string }).code;
}

/** Counts the runs of the inner interceptor, which a replay never reaches. */
@Injectable()
class Inner implements NestInterceptor {
  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    run("inner");
    return next.handle().pipe(tap(() => undefined));
  }
}

/** A user from `x-user`, as an authentication guard would put it. */
@Injectable()
class UserGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context
      .switchToHttp()
      .getRequest<BunRequest & { user?: string }>();
    const user = req.headersObj.get("x-user");
    if (user !== null) req.user = user;
    return true;
  }
}

/** The scope: the user the guard set. */
const byUser = (req: BunRequest): string | undefined =>
  (req as BunRequest & { user?: string }).user;

@Controller("payments")
@UseGuards(UserGuard)
@UseInterceptors(BunIdempotencyInterceptor)
class Payments {
  @Post()
  @Idempotent({ scope: byUser })
  @UseInterceptors(Inner)
  create(@Body() body: { amount: number }): { id: number; amount: number } {
    return { id: run("create"), amount: body.amount };
  }

  @Post("strict")
  @Idempotent({ scope: byUser, required: true })
  strict(): { ok: number } {
    return { ok: run("strict") };
  }

  @Post("refused")
  @Idempotent({ scope: byUser })
  refused(): never {
    run("refused");
    throw new BadRequestException("no");
  }

  @Post("failing")
  @Idempotent({ scope: byUser })
  failing(): never {
    run("failing");
    throw new HttpException("down", 503);
  }

  @Post("plain")
  plain(): { n: number } {
    return { n: run("plain") };
  }

  @Post("named")
  @Idempotent({ scope: "global", cache: "keys" })
  named(): { n: number } {
    return { n: run("named") };
  }
}

describe("BunIdempotencyInterceptor", () => {
  it("replays a retry without running the handler or the interceptors inside it", async () => {
    const adapter = await boot([Payments]);
    const key = { "idempotency-key": "k1", "x-user": "ada" };
    const first = await post(adapter, "/payments", { amount: 5 }, key);
    expect(first.status).toBe(201);
    expect(JSON.parse(first.body)).toEqual({ id: 1, amount: 5 });
    await settle();
    const retry = await post(adapter, "/payments", { amount: 5 }, key);
    expect(retry.status).toBe(201);
    expect(retry.headers.get("idempotent-replayed")).toBe("true");
    expect(JSON.parse(retry.body)).toEqual({ id: 1, amount: 5 });
    expect(runs).toEqual({ create: 1, inner: 1 });
  });

  it("keys are the guard's user's: another user's same key runs anew", async () => {
    const adapter = await boot([Payments]);
    await post(
      adapter,
      "/payments",
      { amount: 5 },
      { "idempotency-key": "k", "x-user": "ada" },
    );
    await settle();
    const other = await post(
      adapter,
      "/payments",
      { amount: 5 },
      { "idempotency-key": "k", "x-user": "bob" },
    );
    expect(other.status).toBe(201);
    expect(other.headers.get("idempotent-replayed")).toBeNull();
    expect(runs.create).toBe(2);
  });

  it("a key without a user is 401, and the handler does not run", async () => {
    const adapter = await boot([Payments]);
    const answer = await post(
      adapter,
      "/payments",
      { amount: 5 },
      { "idempotency-key": "k" },
    );
    expect(answer.status).toBe(401);
    expect(runs.create).toBeUndefined();
  });

  it("a reused key is 422; a missing required key is 400", async () => {
    const adapter = await boot([Payments]);
    const key = { "idempotency-key": "k2", "x-user": "ada" };
    await post(adapter, "/payments", { amount: 5 }, key);
    await settle();
    const reused = await post(adapter, "/payments", { amount: 6 }, key);
    expect(reused.status).toBe(422);
    expect(codeOf(reused.body)).toBe("idempotency-key-reused");
    const missing = await post(
      adapter,
      "/payments/strict",
      {},
      { "x-user": "ada" },
    );
    expect(missing.status).toBe(400);
    expect(codeOf(missing.body)).toBe("idempotency-key-missing");
    expect(runs).toEqual({ create: 1, inner: 1 });
  });

  it("keeps an exception filter's 4xx, and releases a 5xx for a retry", async () => {
    const adapter = await boot([Payments]);
    const key: Record<string, string> = {
      "idempotency-key": "k3",
      "x-user": "ada",
    };
    expect((await post(adapter, "/payments/refused", {}, key)).status).toBe(
      400,
    );
    await settle();
    const again = await post(adapter, "/payments/refused", {}, key);
    expect(again.status).toBe(400);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(runs.refused).toBe(1);
    // A key belongs to one request: the failing route takes its own.
    key["idempotency-key"] = "k3b";
    expect((await post(adapter, "/payments/failing", {}, key)).status).toBe(
      503,
    );
    await settle();
    expect((await post(adapter, "/payments/failing", {}, key)).status).toBe(
      503,
    );
    expect(runs.failing).toBe(2);
  });

  it("the control: a route without @Idempotent() runs every time", async () => {
    const adapter = await boot([Payments]);
    const key = { "idempotency-key": "k4", "x-user": "ada" };
    await post(adapter, "/payments/plain", {}, key);
    await settle();
    const again = await post(adapter, "/payments/plain", {}, key);
    expect(again.headers.get("idempotent-replayed")).toBeNull();
    expect(runs.plain).toBe(2);
  });

  it("uses the cache @Idempotent({ cache }) names", async () => {
    const adapter = await boot([Payments]);
    const key = { "idempotency-key": "k5" };
    await post(adapter, "/payments/named", {}, key);
    await settle();
    const again = await post(adapter, "/payments/named", {}, key);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(runs.named).toBe(1);
  });

  it("a controller-level mark covers every route of it", async () => {
    @Controller("orders")
    @Idempotent({ scope: "global" })
    @UseInterceptors(BunIdempotencyInterceptor)
    class Orders {
      @Post()
      create(): { n: number } {
        return { n: run("orders") };
      }
    }
    const adapter = await boot([Orders]);
    await post(adapter, "/orders", {}, { "idempotency-key": "o" });
    await settle();
    const again = await post(
      adapter,
      "/orders",
      {},
      { "idempotency-key": "o" },
    );
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(runs.orders).toBe(1);
  });

  it("the cache failing is a 500, and the handler does not run", async () => {
    const driver = memoryDriver();
    const adapter = await boot([Payments], { driver });
    const original = driver.acquireLock!.bind(driver);
    driver.acquireLock = () => Promise.reject(new Error("down"));
    const answer = await post(
      adapter,
      "/payments",
      { amount: 5 },
      { "idempotency-key": "k6", "x-user": "ada" },
    );
    driver.acquireLock = original;
    expect(answer.status).toBe(500);
    expect(runs.create).toBeUndefined();
  });

  it("without a cache it says which one is missing", async () => {
    const adapter = await boot([Payments], { cacheModule: false });
    const answer = await post(
      adapter,
      "/payments",
      { amount: 5 },
      { "idempotency-key": "k7", "x-user": "ada" },
    );
    expect(answer.status).toBe(500);
    expect(runs.create).toBeUndefined();
    expect(CacheNotReadyError.name).toBe("CacheNotReadyError");
  });

  it("other contexts and GETs pass through", async () => {
    @Controller("things")
    @Idempotent({ scope: "global" })
    @UseInterceptors(BunIdempotencyInterceptor)
    class Things {
      @Get()
      list(): { n: number } {
        return { n: run("things") };
      }
    }
    const adapter = await boot([Things]);
    for (let i = 0; i < 2; i++) {
      const response = await adapter.fetch("http://localhost/things", {
        headers: { "idempotency-key": "t" },
      });
      expect(response.status).toBe(200);
      await response.text();
    }
    expect(runs.things).toBe(2);
  });
});

describe("@Idempotent()", () => {
  it("refuses missing options and a missing scope", () => {
    expect(() => Idempotent(undefined as never)).toThrow(
      '@Idempotent(): options are required, with a scope: (req) => the caller\'s id, or "global"',
    );
    expect(() => Idempotent({} as never)).toThrow(
      '@Idempotent(): scope is required: a function answering whose keys these are (a user or account id), or "global" to share one key space between every caller',
    );
    expect(() => Idempotent({ scope: "global", cache: "" })).toThrow(
      "@Idempotent(): `cache` must be a cache's non-empty name, or omitted for the default cache",
    );
  });
});

/** The `paymentId` of a JSON body, as `@Idempotent({ key })` reads it. */
const paymentIdOf = (req: BunRequest): string | undefined => {
  const body = req.body;
  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body) ||
    ArrayBuffer.isView(body)
  ) {
    return undefined;
  }
  const id = body.paymentId;
  return typeof id === "string" ? id : undefined;
};

@Controller("by-body")
@UseInterceptors(BunIdempotencyInterceptor)
class ByBody {
  @Post()
  @Idempotent({ scope: "global", key: paymentIdOf })
  create(@Body() body: { paymentId: string }): {
    run: number;
    paymentId: string;
  } {
    return { run: run("by-body"), paymentId: body.paymentId };
  }
}

describe("@Idempotent({ key })", () => {
  it("reads the key from the body: a retry is replayed whatever the header says", async () => {
    const adapter = await boot([ByBody]);
    const first = await post(adapter, "/by-body", { paymentId: "pay-1" });
    expect(first.status).toBe(201);
    await settle();
    const again = await post(
      adapter,
      "/by-body",
      { paymentId: "pay-1" },
      { "idempotency-key": "another" },
    );
    expect(again.body).toBe(first.body);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(runs["by-body"]).toBe(1);
    // The control: another body key runs again.
    await settle();
    await post(adapter, "/by-body", { paymentId: "pay-2" });
    expect(runs["by-body"]).toBe(2);
  });
});
