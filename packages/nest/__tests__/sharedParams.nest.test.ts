/**
 * A guard or interceptor that rewrites `request.params` in place, as code
 * written for `@nestjs/platform-express` may, changes only its own request.
 * The router caches a match per path, and binding that cached object let one
 * client's rewrite reach every later and concurrent request to the path.
 *
 * `reflect-metadata` is imported last per the import-sort rule.
 */
import type {
  CallHandler,
  CanActivate,
  ExecutionContext,
  INestApplication,
  NestInterceptor,
} from "@nestjs/common";
import type { Observable } from "rxjs";
import type { BunRequest } from "../lib";
import {
  Controller,
  Get,
  Injectable,
  Module,
  Param,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib";
import "reflect-metadata";

/** Released by the test to let a waiting guard finish. */
let releaseGuard: () => void = () => {};

/** Sets the tenant from `x-tenant`; with `x-wait`, then waits for the test. */
@Injectable()
class TenantGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<BunRequest>();
    const tenant = request.get("x-tenant");
    if (tenant !== null) {
      request.params.tenant = tenant;
    }
    if (request.get("x-wait") !== null) {
      const { promise, resolve } = Promise.withResolvers<void>();
      releaseGuard = resolve;
      await promise;
    }
    return true;
  }
}

/** Normalises the id in place, as an interceptor may on Express. */
@Injectable()
class NormaliseId implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<BunRequest>();
    request.params.id = `n-${String(request.params.id)}`;
    return next.handle();
  }
}

@Controller()
class ReportsController {
  @Get("reports/:tenant")
  @UseGuards(TenantGuard)
  report(@Param("tenant") tenant: string): object {
    return { tenant };
  }

  @Get("items/:id")
  @UseInterceptors(NormaliseId)
  item(@Param("id") id: string): object {
    return { id };
  }
}

@Module({ controllers: [ReportsController] })
class AppModule {}

let app: INestApplication;
let adapter: BunHttpAdapter;
let base: string;

beforeAll(async () => {
  adapter = new BunHttpAdapter();
  app = await NestFactory.create(AppModule, adapter, { logger: false });
  await app.listen(0);
  base = `http://127.0.0.1:${adapter.listeningPort}`;
});

afterAll(async () => {
  await app?.close();
});

/** The JSON body of a GET to `path`, over the socket. */
async function get(
  path: string,
  headers: Record<string, string> = {},
): Promise<unknown> {
  return (await fetch(`${base}${path}`, { headers })).json();
}

describe("@bunnery/nest: a guard's in-place write to request.params", () => {
  it("reaches its own request only", async () => {
    expect(await get("/reports/public", { "x-tenant": "acme" })).toEqual({
      tenant: "acme",
    });
    expect(await get("/reports/public")).toEqual({ tenant: "public" });
    expect(await get("/reports/other")).toEqual({ tenant: "other" });
  });

  it("reaches neither of two requests in flight at once", async () => {
    const a = get("/reports/public", { "x-tenant": "acme", "x-wait": "1" });
    try {
      await Bun.sleep(20);
      expect(await get("/reports/public")).toEqual({ tenant: "public" });
    } finally {
      releaseGuard();
    }
    expect(await a).toEqual({ tenant: "acme" });
  });

  it("holds through fetch() as well as the socket", async () => {
    const a = await adapter.fetch("/reports/public", {
      headers: { "x-tenant": "acme" },
    });
    expect(await a.json()).toEqual({ tenant: "acme" });
    const b = await adapter.fetch("/reports/public");
    expect(await b.json()).toEqual({ tenant: "public" });
  });
});

describe("@bunnery/nest: an interceptor's in-place write to request.params", () => {
  it("is applied once per request, never piled on the last one's", async () => {
    for (let i = 0; i < 3; i++) {
      expect(await get("/items/7")).toEqual({ id: "n-7" });
    }
  });
});
