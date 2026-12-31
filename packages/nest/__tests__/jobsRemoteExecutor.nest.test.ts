/**
 * `BunRemoteExecutorHost.executor()` and a `BunRemoteExecutorModule` with no `path`: the
 * executor the module builds from the `@RemoteHandler` methods, served by the application
 * itself (`serveHttp()` on a port of its own), with no HTTP adapter required, under
 * `NestFactory.createApplicationContext()` too.
 *
 * `reflect-metadata` is imported last, as the other suites do.
 */
import type { OnModuleInit, Type } from "@nestjs/common";
import type { RemoteHttpServer } from "@bunnery/jobs/remote/serve";
import { ConfigError } from "@bunnery/common";
import { signEnvelope } from "@bunnery/jobs/remote";
import { serveHttp } from "@bunnery/jobs/remote/serve";
import { Inject, Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { afterEach, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import {
  BunRemoteExecutorHost,
  BunRemoteExecutorModule,
  JobData,
  RemoteHandler,
} from "../lib/jobs/index";
import "reflect-metadata";

/** The executor's secret: at least 32 bytes. */
const SECRET = "test-secret-0123456789abcdefghij";

/** What to stop or close after each test. */
const cleanups: (() => Promise<unknown> | unknown)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

let counter = 0;

/** A signed invoke of one `name` job, as a worker sends it. */
async function invokeRequest(url: string, name: string) {
  counter += 1;
  const id = `job_${counter}`;
  const now = Date.now();
  const envelope = {
    v: 1,
    op: "invoke",
    id: `inv_${counter}`,
    now,
    deadlineAt: now + 30_000,
    namespace: "ns",
    queue: "q",
    worker: { id: "worker-1", key: "svc.q" },
    jobs: [
      {
        id,
        name,
        data: { name: "Ada" },
        attempt: 1,
        idempotencyKey: `ns:q:${id}:1`,
        fence: `token-${id}:1000`,
        delivery: 1,
      },
    ],
  };
  const body = JSON.stringify(envelope);
  return new Request(url, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "bun-jobs-protocol": "1",
      "bun-jobs-id": envelope.id,
      "bun-jobs-signature": await signEnvelope(body, {
        direction: "request",
        secret: SECRET,
      }),
    },
  });
}

/** The first outcome of an executor's answer. */
async function outcome(response: Response) {
  const answer = (await response.json()) as {
    outcomes: {
      op: string;
      status?: string;
      result?: unknown;
      code?: string;
    }[];
  };
  return answer.outcomes[0];
}

/** A provider the handler injects: Nest's dependency injection reaches it. */
@Injectable()
class Greeter {
  greet(name: string) {
    return `hello ${name}`;
  }
}

@Injectable()
class Handlers {
  constructor(@Inject(Greeter) readonly greeter: Greeter) {}

  @RemoteHandler("greet")
  greet(@JobData("name") name: string) {
    return this.greeter.greet(name);
  }
}

/** The application module around `BunRemoteExecutorModule.forRoot(options)`. */
function appModule(
  options: Parameters<typeof BunRemoteExecutorModule.forRoot>[0],
  providers: Type<unknown>[] = [],
): Type<unknown> {
  class AppModule {}
  Module({
    imports: [BunRemoteExecutorModule.forRoot(options)],
    providers: [Greeter, Handlers, ...providers],
  })(AppModule);
  return AppModule;
}

/** Serves `host`'s executor with `serveHttp()` on a free port, stopped afterwards. */
function serve(host: BunRemoteExecutorHost): RemoteHttpServer {
  const server = serveHttp(host.executor(), {
    port: 0,
    hostname: "127.0.0.1",
    path: "/bun-jobs",
  });
  cleanups.push(() => server.stop(true));
  return server;
}

describe("BunRemoteExecutorModule with no path", () => {
  it("runs on an application context, with no HTTP adapter, served by serveHttp()", async () => {
    const app = await NestFactory.createApplicationContext(
      appModule({ secret: SECRET }),
      { logger: false, abortOnError: false },
    );
    cleanups.push(() => app.close());
    const server = serve(app.get(BunRemoteExecutorHost));

    const answer = await fetch(await invokeRequest(server.url.href, "greet"));
    expect(answer.status).toBe(200);
    expect(await outcome(answer)).toMatchObject({
      status: "completed",
      result: "hello Ada",
    });
    const readyz = await fetch(new URL("/bun-jobs/readyz", server.url));
    expect(readyz.status).toBe(200);
  });

  it("mounts nothing on an HTTP application's adapter", async () => {
    const adapter = new BunHttpAdapter(30_000);
    const app = await NestFactory.create(
      appModule({ secret: SECRET }),
      adapter,
      {
        logger: false,
        abortOnError: false,
      },
    );
    cleanups.push(() => app.close());
    await app.init();

    const mounted = await adapter.fetch(
      await invokeRequest("http://localhost/executor", "greet"),
    );
    expect(mounted.status).toBe(404);
    const answer = await app.get(BunRemoteExecutorHost).executor()(
      await invokeRequest("http://localhost/", "greet"),
    );
    expect(await outcome(answer)).toMatchObject({ result: "hello Ada" });
  });

  it("drains the executor it serves elsewhere when drainOnShutdown is set", async () => {
    const app = await NestFactory.createApplicationContext(
      appModule({ secret: SECRET, drainOnShutdown: { graceMs: 1_000 } }),
      { logger: false, abortOnError: false },
    );
    const host = app.get(BunRemoteExecutorHost);
    const server = serve(host);
    await app.close();

    expect(await host.readiness()).toMatchObject({
      ready: false,
      reason: "draining",
    });
    const refused = await fetch(await invokeRequest(server.url.href, "greet"));
    expect(await outcome(refused)).toMatchObject({
      op: "rejected",
      code: "DRAINING",
    });
  });
});

describe("BunRemoteExecutorHost.executor()", () => {
  it("is the executor the mount at path serves", async () => {
    const adapter = new BunHttpAdapter(30_000);
    const app = await NestFactory.create(
      appModule({ secret: SECRET, path: "/executor" }),
      adapter,
      { logger: false, abortOnError: false },
    );
    cleanups.push(() => app.close());
    await app.init();
    const executor = app.get(BunRemoteExecutorHost).executor();

    const before = await adapter.fetch(
      await invokeRequest("http://localhost/executor", "greet"),
    );
    expect(await outcome(before)).toMatchObject({ result: "hello Ada" });
    await executor.drain({ graceMs: 0 });
    const after = await adapter.fetch(
      await invokeRequest("http://localhost/executor", "greet"),
    );
    expect(await outcome(after)).toMatchObject({
      op: "rejected",
      code: "DRAINING",
    });
  });

  it("is a ConfigError before the application has bootstrapped", async () => {
    const seen: unknown[] = [];

    @Injectable()
    class TooEarly implements OnModuleInit {
      constructor(
        @Inject(BunRemoteExecutorHost) readonly host: BunRemoteExecutorHost,
      ) {}

      onModuleInit() {
        try {
          this.host.executor();
        } catch (error) {
          seen.push(error);
        }
      }
    }

    const app = await NestFactory.createApplicationContext(
      appModule({ secret: SECRET }, [TooEarly]),
      { logger: false, abortOnError: false },
    );
    cleanups.push(() => app.close());
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBeInstanceOf(ConfigError);
    expect(String(seen[0])).toContain(
      "BunRemoteExecutorHost.executor() needs the application to have bootstrapped",
    );
    // Built at bootstrap: there now.
    expect(typeof app.get(BunRemoteExecutorHost).executor()).toBe("function");
  });

  it("still needs an adapter when a path is given", async () => {
    let caught: unknown;
    try {
      const app = await NestFactory.createApplicationContext(
        appModule({ secret: SECRET, path: "/executor" }),
        { logger: false, abortOnError: false },
      );
      await app.close();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    expect(String(caught)).toContain(
      'needs an HTTP adapter to mount on at path "/executor"',
    );
  });
});
