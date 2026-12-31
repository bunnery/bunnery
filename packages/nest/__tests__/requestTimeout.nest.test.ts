/**
 * The adapter's request timeout (`new BunHttpAdapter(ms)`) in a Nest
 * application: a request whose handler has not answered when it runs out is
 * handed to Nest's exception layer as a `RequestTimeoutException` (408), so
 * the application's exception filters answer it as they answer any other
 * exception (bunnery/bunnery#1441).
 */
import "reflect-metadata";
import type { ArgumentsHost, ExceptionFilter } from "@nestjs/common";
import { isRequestTimeoutError } from "@bunnery/common";
import {
  Catch,
  Controller,
  Get,
  HttpException,
  Module,
  RequestTimeoutException,
  UseFilters,
} from "@nestjs/common";
import { APP_FILTER, NestFactory } from "@nestjs/core";
import { describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";

/** The part of the response a filter uses here. */
interface FilterResponse {
  status: (code: number) => FilterResponse;
  json: (body: unknown) => unknown;
}

/** What the filters below were given, in order. */
const caught: { by: string; exception: unknown }[] = [];

/** Answers a request timeout as the application's own JSON shape. */
@Catch(RequestTimeoutException)
class TimeoutFilter implements ExceptionFilter {
  catch(exception: RequestTimeoutException, host: ArgumentsHost) {
    caught.push({ by: "global", exception });
    host
      .switchToHttp()
      .getResponse<FilterResponse>()
      .status(503)
      .json({ error: "busy", retry: true });
  }
}

/** A filter scoped to one handler, which a timeout does not reach. */
@Catch()
class ScopedFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    caught.push({ by: "scoped", exception });
    host
      .switchToHttp()
      .getResponse<FilterResponse>()
      .status(500)
      .json({ scoped: true });
  }
}

@Controller()
class TimeoutController {
  @Get("stuck")
  async stuck() {
    await new Promise(() => undefined);
  }

  @Get("late")
  async late() {
    await Bun.sleep(250);
    return { late: true };
  }

  @Get("quick")
  quick() {
    return { quick: true };
  }

  @Get("teapot")
  teapot() {
    throw new HttpException("short and stout", 418);
  }

  @Get("scoped")
  @UseFilters(ScopedFilter)
  async scoped() {
    await new Promise(() => undefined);
  }
}

@Module({ controllers: [TimeoutController] })
class TimeoutModule {}

@Module({
  controllers: [TimeoutController],
  providers: [{ provide: APP_FILTER, useClass: TimeoutFilter }],
})
class ProvidedFilterModule {}

/** A Nest application on an adapter whose request timeout is `ms`. */
async function start(
  ms: number,
  options: { filter?: boolean; module?: typeof TimeoutModule } = {},
) {
  const adapter = new BunHttpAdapter(ms);
  const app = await NestFactory.create(
    options.module ?? TimeoutModule,
    adapter,
    { logger: false },
  );
  if (options.filter) {
    app.useGlobalFilters(new TimeoutFilter());
  }
  await app.init();
  return { adapter, app };
}

describe("bun-nest: a request timeout goes through Nest's exception layer", () => {
  it("answers with Nest's own 408 JSON by default", async () => {
    const { adapter, app } = await start(100);
    try {
      const started = performance.now();
      const res = await adapter.fetch("/stuck");
      expect(performance.now() - started).toBeLessThan(2_000);
      expect(res.status).toBe(408);
      expect(res.headers.get("content-type")).toStartWith("application/json");
      expect(await res.json()).toEqual({
        message: "Request Timeout",
        statusCode: 408,
      });
    } finally {
      await app.close();
    }
  });

  it("answers the same over a socket", async () => {
    const { app } = await start(100);
    try {
      await app.listen(0);
      const res = await fetch(`${await app.getUrl()}/stuck`);
      expect(res.status).toBe(408);
      expect(await res.json()).toEqual({
        message: "Request Timeout",
        statusCode: 408,
      });
    } finally {
      await app.close();
    }
  });

  it("is shaped by a global exception filter, given a RequestTimeoutException caused by the timeout", async () => {
    caught.length = 0;
    const { adapter, app } = await start(100, { filter: true });
    try {
      const res = await adapter.fetch("/stuck");
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "busy", retry: true });
      expect(caught.map(({ by }) => by)).toEqual(["global"]);
      const exception = caught[0].exception;
      expect(exception).toBeInstanceOf(RequestTimeoutException);
      expect((exception as RequestTimeoutException).getStatus()).toBe(408);
      expect(
        isRequestTimeoutError((exception as RequestTimeoutException).cause),
      ).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("is shaped by a filter provided as APP_FILTER", async () => {
    caught.length = 0;
    const { adapter, app } = await start(100, {
      module: ProvidedFilterModule,
    });
    try {
      const res = await adapter.fetch("/stuck");
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "busy", retry: true });
      expect(caught.map(({ by }) => by)).toEqual(["global"]);
    } finally {
      await app.close();
    }
  });

  it("does not reach a filter scoped to the handler, which is still running", async () => {
    caught.length = 0;
    const { adapter, app } = await start(100, { filter: true });
    try {
      const res = await adapter.fetch("/scoped");
      expect(res.status).toBe(503);
      expect(caught.map(({ by }) => by)).toEqual(["global"]);
    } finally {
      await app.close();
    }
  });

  it("keeps the first answer when the handler answers after the timeout", async () => {
    const { adapter, app } = await start(100);
    try {
      const res = await adapter.fetch("/late");
      expect(res.status).toBe(408);
      expect(await res.json()).toEqual({
        message: "Request Timeout",
        statusCode: 408,
      });
      // The handler's own answer comes later and is dropped; the adapter
      // keeps serving.
      await Bun.sleep(300);
      expect(await (await adapter.fetch("/quick")).json()).toEqual({
        quick: true,
      });
    } finally {
      await app.close();
    }
  });

  it("leaves a handler that answers in time, and other exceptions, alone", async () => {
    caught.length = 0;
    const { adapter, app } = await start(1_000, { filter: true });
    try {
      expect(await (await adapter.fetch("/late")).json()).toEqual({
        late: true,
      });
      const teapot = await adapter.fetch("/teapot");
      expect(teapot.status).toBe(418);
      expect(await teapot.json()).toEqual({
        message: "short and stout",
        statusCode: 418,
      });
      expect(caught).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
