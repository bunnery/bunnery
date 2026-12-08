/**
 * A second answer on Nest: a passthrough handler that sends and then returns
 * a value has Nest `reply()` a second time. The first answer stands, nothing
 * throws, and the adapter's router warns once through its `logger` with the
 * method and path, as bun-common's `BunResponse` does under any router.
 *
 * Nest replying `undefined` to a response already sent is not a second
 * answer: an interceptor that answered itself (`BunCacheInterceptor`'s hit)
 * or a passthrough handler that sent and returned nothing.
 *
 * No top-level `await`: it perturbs decorator metadata in other test files.
 */
import type {
  CallHandler,
  ExecutionContext,
  INestApplication,
  NestInterceptor,
} from "@nestjs/common";
import type { BunResponse, LogEvent } from "@kingsleyweb/bun-common";
import { Controller, Get, Module, Res, UseInterceptors } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { createTestLogger } from "@kingsleyweb/bun-common";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { of } from "rxjs";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import "reflect-metadata";

/** Answers the request itself, as a cache hit does, and skips the handler. */
class AnswersItself implements NestInterceptor {
  intercept(context: ExecutionContext, _next: CallHandler) {
    context
      .switchToHttp()
      .getResponse<BunResponse>()
      .send("from the interceptor");
    return of(undefined);
  }
}

@Controller("answers")
class AnswersController {
  /** Sends, then returns a value Nest replies with: two answers. */
  @Get("twice")
  twice(@Res({ passthrough: true }) res: BunResponse) {
    res.send("first");
    return { second: true };
  }

  /** Sends and returns nothing: Nest replies `undefined`, adding nothing. */
  @Get("sent-void")
  sentVoid(@Res({ passthrough: true }) res: BunResponse): void {
    res.send("only");
  }

  /** Never runs: the interceptor answers. */
  @Get("intercepted")
  @UseInterceptors(AnswersItself)
  intercepted() {
    return { handler: true };
  }

  /** One answer: the control. */
  @Get("once")
  once() {
    return { only: true };
  }
}

@Module({ controllers: [AnswersController] })
class AnswersModule {}

/** The warnings in `events`. */
function warnings(events: LogEvent[]): LogEvent[] {
  return events.filter((event) => event.level === "warn");
}

/** Waits until `ready()` holds, for two seconds at most. */
async function until(ready: () => boolean): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!ready() && Date.now() < deadline) {
    await Bun.sleep(5);
  }
}

describe("bun-nest: a second answer", () => {
  let adapter: BunHttpAdapter;
  let app: INestApplication;
  const { logger, events } = createTestLogger();

  beforeAll(async () => {
    adapter = new BunHttpAdapter(0);
    adapter.getInstance().setLogger(logger);
    app = await NestFactory.create(AnswersModule, adapter, { logger: false });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it("keeps the first answer and warns once, naming the request", async () => {
    events.length = 0;
    const response = await adapter.fetch("/answers/twice");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("first");
    // Nest replies after the handler returns, once the first answer has
    // already resolved `fetch()`.
    await until(() => warnings(events).length > 0);
    expect(warnings(events)).toMatchObject([
      {
        message:
          "A second answer was sent for GET /answers/twice and was ignored; the first answer stands. Return after sending, or check res.headersSent.",
        fields: { method: "GET", path: "/answers/twice" },
      },
    ]);
  });

  for (const [path, body] of [
    ["/answers/sent-void", "only"],
    ["/answers/intercepted", "from the interceptor"],
  ] as const) {
    it(`logs nothing when Nest replies undefined after an answer (${path})`, async () => {
      events.length = 0;
      const response = await adapter.fetch(path);
      expect(await response.text()).toBe(body);
      // As long as a warning took to come in the case above, at least.
      await Bun.sleep(50);
      expect(warnings(events)).toEqual([]);
    });
  }

  it("logs nothing for a single answer", async () => {
    events.length = 0;
    const response = await adapter.fetch("/answers/once");
    expect(await response.json()).toEqual({ only: true });
    // As long as the warning above took to come, at least.
    await Bun.sleep(50);
    expect(warnings(events)).toEqual([]);
  });
});
