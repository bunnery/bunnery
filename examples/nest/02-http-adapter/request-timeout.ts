/**
 * The adapter's request timeout in a Nest app: a request whose handler has
 * not answered when `new BunHttpAdapter(ms)` runs out goes through Nest's
 * exception layer, so the app answers it in its own shape.
 *
 * ```bash
 * bun 02-http-adapter/request-timeout.ts
 * ```
 *
 * Worth knowing:
 *
 * - The timeout reaches Nest as a `RequestTimeoutException`. With no filter
 *   of yours, Nest answers it as it answers any `HttpException`: a `408`
 *   with `{ "message": "Request Timeout", "statusCode": 408 }`.
 * - A global exception filter (`app.useGlobalFilters()`, or an `APP_FILTER`
 *   provider) sees it and can answer differently: here a `503` with a
 *   `Retry-After` header and the API's own error body. The exception's
 *   `cause` is the timeout itself, which @bunnery/common's
 *   `isRequestTimeoutError()` recognises, so a filter can tell it from a
 *   `RequestTimeoutException` a controller threw.
 * - A filter scoped to the controller or the method (`@UseFilters()`) does
 *   not see it: that handler is still running when the timeout answers.
 * - The first answer stands. A handler that finishes after the timeout has
 *   its answer dropped (the adapter logs a warning saying so).
 */
import type { ArgumentsHost, ExceptionFilter } from "@nestjs/common";
import { isRequestTimeoutError } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/nest";
import {
  Catch,
  Controller,
  Get,
  Module,
  RequestTimeoutException,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import "reflect-metadata";

title("The request timeout through Nest's exception layer");

/** The part of the response the filter uses. */
interface FilterResponse {
  status: (code: number) => FilterResponse;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
}

/** What the filter decided, for the checks. */
const seen: { fromAdapter: boolean }[] = [];

/**
 * The API's answer to a request it took too long over: a 503 a client may
 * retry, in the API's own error shape.
 */
@Catch(RequestTimeoutException)
class SlowRequestFilter implements ExceptionFilter {
  catch(exception: RequestTimeoutException, host: ArgumentsHost) {
    // The adapter's timeout, rather than one a controller threw itself.
    const fromAdapter = isRequestTimeoutError(exception.cause);
    seen.push({ fromAdapter });
    const res = host.switchToHttp().getResponse<FilterResponse>();
    res.setHeader("Retry-After", "5");
    res.status(503).json({
      error: { code: "busy", message: "Try again in a few seconds." },
    });
  }
}

@Controller("reports")
class ReportsController {
  /** Waits on a slow dependency that never answers. */
  @Get("slow")
  async slow() {
    await new Promise(() => undefined);
  }

  /** Throws its own timeout, which the filter also sees. */
  @Get("upstream")
  upstream() {
    throw new RequestTimeoutException("the upstream took too long");
  }

  @Get("quick")
  quick() {
    return { ready: true };
  }
}

@Module({ controllers: [ReportsController] })
class AppModule {}

/* ------------------------------------------------------------------ */
step("without a filter: Nest's own 408");
{
  const app = await NestFactory.create(AppModule, new BunHttpAdapter(200), {
    logger: false,
  });
  await app.listen(0);
  const base = await app.getUrl();

  const started = performance.now();
  const res = await fetch(`${base}/reports/slow`);
  const waited = performance.now() - started;
  show(`GET /reports/slow after ${waited.toFixed(0)}ms`, res.status);
  checkEqual("the status is 408", res.status, 408);
  check(
    "the answer is JSON",
    res.headers.get("content-type")?.startsWith("application/json") === true,
    res.headers.get("content-type"),
  );
  checkEqual("the body is Nest's", await res.json(), {
    message: "Request Timeout",
    statusCode: 408,
  });
  check("…once the 200ms timeout ran out", waited >= 190, waited);
  checkEqual(
    "a quick route is unaffected",
    await (await fetch(`${base}/reports/quick`)).json(),
    { ready: true },
  );
  await app.close();
}

/* ------------------------------------------------------------------ */
step("with a global filter: the API's own answer");
{
  const app = await NestFactory.create(AppModule, new BunHttpAdapter(200), {
    logger: false,
  });
  // Before listen(): Nest builds its exception layer with the filters
  // registered by then.
  app.useGlobalFilters(new SlowRequestFilter());
  await app.listen(0);
  const base = await app.getUrl();

  const res = await fetch(`${base}/reports/slow`);
  show(
    "GET /reports/slow",
    `${res.status}, Retry-After ${res.headers.get("retry-after")}`,
  );
  checkEqual("the filter's status", res.status, 503);
  checkEqual("the filter's header", res.headers.get("retry-after"), "5");
  checkEqual("the filter's body", await res.json(), {
    error: { code: "busy", message: "Try again in a few seconds." },
  });

  const thrown = await fetch(`${base}/reports/upstream`);
  checkEqual(
    "a controller's own RequestTimeoutException too",
    thrown.status,
    503,
  );
  checkEqual(
    "the filter told the adapter's timeout from the controller's",
    seen,
    [{ fromAdapter: true }, { fromAdapter: false }],
  );
  await app.close();
}

summary();
