/**
 * `SecurityModule`'s route stage on the routes of a router mounted on the
 * adapter: the management API's, a UI's, the application's own routers.
 * Nest's guards never see those routes, so the head middleware runs the
 * stage for them, and each request is still decided once.
 */
import type { BunRequest } from "@bunnery/common";
import type { Security } from "@bunnery/security";
import type { INestApplication, ModuleMetadata } from "@nestjs/common";
import { BunRouter, ConfigError } from "@bunnery/common";
import { BunJobs, MemoryDriver } from "@bunnery/jobs";
import { securityMiddleware } from "@bunnery/security/http";
import { Controller, Get, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { afterEach, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { BunJobsApiModule } from "../lib/jobs/index";
import { BUN_SECURITY, SecurityModule } from "../lib/security/index";
import "reflect-metadata";

/** What to tear down after each test. */
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Reads the caller from `x-user`. */
const identify = (req: BunRequest) => {
  const user = req.request.headers.get("x-user");
  return user === null ? undefined : { user };
};

/** `SecurityModule` with a per-user limit of `limit` a minute. */
const security = (limit: number, settings: { selfTest?: boolean } = {}) =>
  SecurityModule.forRoot({
    policy: {
      limits: [{ id: "per-user", limit, window: "1m", key: "user" }],
    },
    identify,
    logger: () => {},
    ...settings,
  });

@Controller("nest")
class NestRoutes {
  @Get("x")
  x(): string {
    return "x";
  }
}

/** A plain router with a read and a write. */
function plainRouter(): BunRouter {
  const router = new BunRouter();
  router.get("/x", (_req, res) => res.send("x"));
  router.post("/transfer", (_req, res) => res.send("moved"));
  return router;
}

/** Builds `imports` with the Nest routes on a fresh adapter; `init` is called by the caller. */
async function create(
  imports: NonNullable<ModuleMetadata["imports"]>,
): Promise<{ app: INestApplication; adapter: BunHttpAdapter }> {
  class AppModule {}
  Module({ imports, controllers: [NestRoutes] })(AppModule);
  const adapter = new BunHttpAdapter();
  const app = await NestFactory.create(AppModule, adapter, {
    logger: false,
    abortOnError: false,
  });
  cleanups.push(() => app.close());
  return { app, adapter };
}

/** The statuses of `count` GETs of `path` as `user`. */
async function statuses(
  adapter: BunHttpAdapter,
  path: string,
  user: string,
  count = 3,
): Promise<number[]> {
  const seen: number[] = [];
  for (let i = 0; i < count; i++) {
    const response = await adapter.fetch(path, {
      headers: { "x-user": user },
    });
    seen.push(response.status);
  }
  return seen;
}

describe("SecurityModule on a router mounted on the adapter", () => {
  it("applies the per-user limit to a mounted router's routes, as to a controller's", async () => {
    const { app, adapter } = await create([security(1)]);
    adapter.use("/mounted", plainRouter());
    await app.init();

    expect(await statuses(adapter, "/nest/x", "carol")).toEqual([
      200, 429, 429,
    ]);
    expect(await statuses(adapter, "/mounted/x", "dave")).toEqual([
      200, 429, 429,
    ]);
  });

  it("refuses a cross-site POST with a cookie on a mounted router (the CSRF check)", async () => {
    const { app, adapter } = await create([security(100)]);
    adapter.use("/mounted", plainRouter());
    await app.init();

    const forged = await adapter.fetch("/mounted/transfer", {
      method: "POST",
      headers: { cookie: "sid=1", "sec-fetch-site": "cross-site" },
    });
    expect(forged.status).toBe(403);
    // The control: the same POST from the page's own origin passes.
    const own = await adapter.fetch("/mounted/transfer", {
      method: "POST",
      headers: { cookie: "sid=1", "sec-fetch-site": "same-origin" },
    });
    expect(own.status).toBe(200);
    expect(await own.text()).toBe("moved");
  });

  it("counts each request once: a limit of 2 refuses the third, on a controller and on a mount", async () => {
    const { app, adapter } = await create([security(2)]);
    adapter.use("/mounted", plainRouter());
    await app.init();

    expect(await statuses(adapter, "/nest/x", "erin")).toEqual([200, 200, 429]);
    expect(await statuses(adapter, "/mounted/x", "frank")).toEqual([
      200, 200, 429,
    ]);
  });

  it("counts a request once when the mounted router also runs securityMiddleware", async () => {
    const { app, adapter } = await create([security(2)]);
    const engine = app.get<Security<BunRequest>>(BUN_SECURITY);
    const router = new BunRouter();
    router.use(securityMiddleware(engine, { router: adapter.getInstance() }));
    router.get("/x", (_req, res) => res.send("x"));
    adapter.use("/guarded", router);
    await app.init();

    expect(await statuses(adapter, "/guarded/x", "grace")).toEqual([
      200, 200, 429,
    ]);
  });

  it("applies the limit to BunJobsApiModule's routes", async () => {
    const jobs = new BunJobs({
      namespace: `nest-sec-${Math.random().toString(36).slice(2, 8)}`,
      driver: new MemoryDriver(),
      publishEvents: true,
    });
    cleanups.push(async () => {
      await jobs.close();
    });
    const { app, adapter } = await create([
      security(1),
      BunJobsApiModule.forRoot({
        jobs,
        basePath: "/admin/jobs",
        authorize: () => true,
      }),
    ]);
    await app.init();

    expect(await statuses(adapter, "/admin/jobs/meta", "heidi")).toEqual([
      200, 429, 429,
    ]);
  });

  it("fails the boot self-test for a router mounted before SecurityModule was built", async () => {
    const adapter = new BunHttpAdapter();
    adapter.use("/early", plainRouter());
    class AppModule {}
    Module({ imports: [security(1)], controllers: [NestRoutes] })(AppModule);
    const app = await NestFactory.create(AppModule, adapter, {
      logger: false,
      abortOnError: false,
    });
    cleanups.push(() => app.close());

    const message =
      "the routes of a router mounted before SecurityModule was built skip its route stage (GET /early/x, POST /early/transfer): mount the router after NestFactory.create()";
    await expect(app.init()).rejects.toThrow(message);
    await expect(app.init()).rejects.toBeInstanceOf(ConfigError);
  });

  it("boots with selfTest: false, a router mounted early still unchecked", async () => {
    const adapter = new BunHttpAdapter();
    adapter.use("/early", plainRouter());
    class AppModule {}
    Module({
      imports: [security(1, { selfTest: false })],
      controllers: [NestRoutes],
    })(AppModule);
    const app = await NestFactory.create(AppModule, adapter, {
      logger: false,
      abortOnError: false,
    });
    cleanups.push(() => app.close());
    await app.init();

    // Its routes answer ahead of the head middleware: the documented limit.
    expect(await statuses(adapter, "/early/x", "ivan")).toEqual([
      200, 200, 200,
    ]);
  });
});
