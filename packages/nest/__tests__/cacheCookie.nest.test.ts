/**
 * `BunCacheInterceptor` on a route that answers from a session cookie, as a
 * session guard or better-auth would: a request carrying a `Cookie` is
 * treated as one carrying `Authorization`. Its answer is not stored unless
 * `@CacheKey` (or `varyBy` naming the cookie) says the key covers it, or the
 * response allows a shared cache to store it. Through a real Nest
 * application on @bunnery/nest's adapter, answered by its socket-free
 * `fetch()`, over a real cache on the memory driver.
 */
import type { BunRequest } from "@bunnery/common";
import type { INestApplication } from "@nestjs/common";
import { memoryDriver } from "@bunnery/cache";
import {
  Controller,
  Get,
  Header,
  Module,
  Req,
  UseInterceptors,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { afterEach, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib";
import {
  BunCacheInterceptor,
  BunCacheModule,
  CacheKey,
  CacheTTL,
} from "../lib/cache/index";
import "reflect-metadata";

/** Applications to close after each test. */
const apps: INestApplication[] = [];

afterEach(async () => {
  for (const app of apps.splice(0).reverse()) {
    await app.close();
  }
});

/** Handler runs per route. */
let runs: Record<string, number> = {};

/** The session a request's cookie names, or `null`. */
function sessionOf(req: BunRequest): string | null {
  const session = req.cookies?.session;
  return typeof session === "string" ? session : null;
}

/** Counts a run of `name` and answers the requester's session. */
function me(name: string, req: BunRequest): { user: string | null } {
  runs[name] = (runs[name] ?? 0) + 1;
  return { user: sessionOf(req) };
}

@UseInterceptors(BunCacheInterceptor)
@CacheTTL(60_000)
@Controller("session")
class SessionController {
  @Get("me")
  plain(@Req() req: BunRequest) {
    return me("plain", req);
  }

  @Get("slow")
  async slow(@Req() req: BunRequest) {
    await Bun.sleep(20);
    return me("slow", req);
  }

  @CacheKey((context) => {
    const req = context.switchToHttp().getRequest<BunRequest>();
    return `session:${sessionOf(req) ?? "none"}`;
  })
  @Get("keyed")
  keyed(@Req() req: BunRequest) {
    return me("keyed", req);
  }

  @Header("Cache-Control", "public, max-age=60")
  @Get("public")
  shared(@Req() req: BunRequest) {
    return me("public", req);
  }
}

@UseInterceptors(BunCacheInterceptor.with({ varyBy: ["cookie"] }))
@CacheTTL(60_000)
@Controller("vary")
class VaryController {
  @Get("me")
  varied(@Req() req: BunRequest) {
    return me("varied", req);
  }
}

/** An application of the two controllers over a memory cache. */
async function boot(): Promise<BunHttpAdapter> {
  runs = {};
  class AppModule {}
  Module({
    imports: [
      BunCacheModule.forRoot({ driver: memoryDriver(), sweepInterval: 0 }),
    ],
    controllers: [SessionController, VaryController],
  })(AppModule);
  const adapter = new BunHttpAdapter(0);
  const app = await NestFactory.create(AppModule, adapter, { logger: false });
  await app.init();
  apps.push(app);
  return adapter;
}

/** `GET path` with the session cookie `session` (none for `undefined`): `X-Cache` and the user answered. */
async function get(
  adapter: BunHttpAdapter,
  path: string,
  session: string | undefined,
): Promise<{ xCache: string | null; user: string | null }> {
  const response = await adapter.fetch(`http://localhost${path}`, {
    headers: session === undefined ? {} : { cookie: `session=${session}` },
  });
  const body = (await response.json()) as { user: string | null };
  return { xCache: response.headers.get("x-cache"), user: body.user };
}

/** Waits a few macrotasks, for a write the response did not wait for. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

describe("BunCacheInterceptor: a request with a Cookie", () => {
  it("does not store its answer: each session, and a request without one, gets its own", async () => {
    const adapter = await boot();
    expect((await get(adapter, "/session/me", "alice")).user).toBe("alice");
    await settle();
    const bob = await get(adapter, "/session/me", "bob");
    expect(bob.user).toBe("bob");
    expect(bob.xCache).not.toBe("HIT");
    expect((await get(adapter, "/session/me", undefined)).user).toBeNull();
    const bearer = await adapter.fetch("http://localhost/session/me", {
      headers: { authorization: "Bearer x" },
    });
    expect(((await bearer.json()) as { user: string | null }).user).toBeNull();
    expect(runs.plain).toBe(3);
  });

  it("concurrent sessions each run the handler", async () => {
    const adapter = await boot();
    const answers = await Promise.all(
      ["carol", "dave", "erin"].map((s) => get(adapter, "/session/slow", s)),
    );
    expect(answers.map((a) => a.user)).toEqual(["carol", "dave", "erin"]);
    expect(runs.slow).toBe(3);
  });

  it("@CacheKey covering the session stores each session apart", async () => {
    const adapter = await boot();
    await get(adapter, "/session/keyed", "alice");
    await settle();
    const again = await get(adapter, "/session/keyed", "alice");
    expect(again.xCache).toBe("HIT");
    expect(again.user).toBe("alice");
    expect((await get(adapter, "/session/keyed", "bob")).user).toBe("bob");
    expect(runs.keyed).toBe(2);
  });

  it('varyBy: ["cookie"] stores each session apart', async () => {
    const adapter = await boot();
    await get(adapter, "/vary/me", "alice");
    await settle();
    expect((await get(adapter, "/vary/me", "alice")).xCache).toBe("HIT");
    expect((await get(adapter, "/vary/me", "bob")).user).toBe("bob");
    expect(runs.varied).toBe(2);
  });

  it("a public answer is stored, as for Authorization", async () => {
    const adapter = await boot();
    await get(adapter, "/session/public", "alice");
    await settle();
    expect((await get(adapter, "/session/public", "bob")).xCache).toBe("HIT");
    expect(runs.public).toBe(1);
  });
});
