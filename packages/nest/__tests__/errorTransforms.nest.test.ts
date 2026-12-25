/**
 * `res.addResponseTransform(t, { errors: true })` on @bunnery/nest's adapter:
 * the transform runs once on every answer a Nest application gives a request,
 * the ones its error handling makes included: an exception filter's on the
 * response the request started with, and the adapter's own error page.
 */
import type {
  BunRequest,
  BunResponse,
  BunResponseTransform,
  NextFunction,
} from "@bunnery/common";
import type { ArgumentsHost, ExceptionFilter } from "@nestjs/common";
import {
  BadRequestException,
  Catch,
  Controller,
  Get,
  Module,
  NotFoundException,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib";
import "reflect-metadata";

/** A transform that wraps a body's text and counts its runs in a header. */
const wrapping: BunResponseTransform = {
  transform: (response) => {
    const headers = new Headers(response.headers);
    headers.delete("Content-Length");
    headers.append("x-wrapped", "1");
    const body = new ReadableStream({
      async start(controller) {
        controller.enqueue(
          new TextEncoder().encode(`<${await response.text()}>`),
        );
        controller.close();
      },
    });
    return new Response(body, { status: response.status, headers });
  },
};

/** Registers the transform on every response. */
const wrap = (_req: BunRequest, res: BunResponse, next: NextFunction) => {
  res.addResponseTransform(wrapping, { first: true, errors: true });
  next();
};

@Controller()
class AppController {
  @Get("ok")
  ok() {
    return { ok: true };
  }

  @Get("http")
  http() {
    throw new BadRequestException("the secret");
  }

  @Get("plain")
  plain() {
    throw new Error("the secret");
  }
}

@Module({ controllers: [AppController] })
class AppModule {}

/** Answers every exception with its message, under another status. */
@Catch()
class MessageFilter implements ExceptionFilter {
  catch(error: Error, host: ArgumentsHost) {
    const status = error instanceof NotFoundException ? 404 : 418;
    host
      .switchToHttp()
      .getResponse<BunResponse>()
      .status(status)
      .send(error.message);
  }
}

describe("addResponseTransform({ errors: true }) in a Nest application", () => {
  for (const filtered of [false, true]) {
    it(`runs once on every answer${filtered ? ", an exception filter's included" : ""}`, async () => {
      const adapter = new BunHttpAdapter();
      const app = await NestFactory.create(AppModule, adapter, {
        logger: false,
      });
      app.use(wrap);
      if (filtered) app.useGlobalFilters(new MessageFilter());
      await app.init();
      try {
        for (const [path, status] of [
          ["/ok", 200],
          ["/http", filtered ? 418 : 400],
          ["/plain", filtered ? 418 : 500],
          ["/nowhere", 404],
        ] as const) {
          const response = await adapter.fetch(path);
          expect([path, response.status]).toEqual([path, status]);
          expect(response.headers.get("x-wrapped")).toBe("1");
          expect(await response.text()).toMatch(/^<[^<]+>$/);
        }
      } finally {
        await app.close();
      }
    });
  }

  it("runs the transform of the request it answers, when two fail on one error", async () => {
    const adapter = new BunHttpAdapter();
    const failing = Promise.withResolvers<never>();
    let waiting = 0;
    adapter.use((req, res, next) => {
      const key = req.getHeader("x-key");
      res.addResponseTransform(
        {
          transform: (response) =>
            new Response(null, {
              status: response.status,
              headers: { "x-sealed-for": key! },
            }),
        },
        { errors: true },
      );
      next();
    });
    adapter.get("/boom", async () => {
      if (++waiting === 2) failing.reject(Object.freeze(new Error("down")));
      await failing.promise;
    });
    const replies = await Promise.all(
      ["a", "b"].map((key) =>
        adapter.fetch("/boom", { headers: { "x-key": key } }),
      ),
    );
    expect(
      replies.map(({ status, headers }) => [
        status,
        headers.get("x-sealed-for"),
      ]),
    ).toEqual([
      [500, "a"],
      [500, "b"],
    ]);
  });

  it("runs on the adapter's own error page and its error handler's answer", async () => {
    for (const handled of [false, true]) {
      const adapter = new BunHttpAdapter();
      adapter.use(wrap);
      adapter.get("/boom", () => {
        throw new Error("the secret");
      });
      if (handled) {
        adapter.setErrorHandler((error, _req, res, _next) => {
          res.status(503).send((error as Error).message);
        });
      }
      const response = await adapter.fetch("/boom");
      expect(response.status).toBe(handled ? 503 : 500);
      expect(response.headers.get("x-wrapped")).toBe("1");
      const text = await response.text();
      expect(text.startsWith("<") && text.endsWith(">")).toBe(true);
      expect(text.includes("the secret")).toBe(handled);
    }
  });

  it("gives the transform the body of the adapter's own error page and its error handler's answer", async () => {
    for (const handled of [false, true]) {
      const adapter = new BunHttpAdapter();
      const seen: unknown[] = [];
      adapter.use((_req: BunRequest, res: BunResponse, next: NextFunction) => {
        res.addResponseTransform(
          {
            transform: (response, context) => {
              seen.push(context.body);
              return response;
            },
          },
          { errors: true },
        );
        next();
      });
      adapter.get("/boom", () => {
        throw Object.assign(new Error("the secret"), { status: 400 });
      });
      if (handled) {
        adapter.setErrorHandler((_error, _req, res, _next) => {
          res.status(400).json({ problem: "bad" });
        });
      }
      const response = await adapter.fetch("/boom");
      expect(response.status).toBe(400);
      const text = await response.text();
      expect(seen).toEqual([handled ? '{"problem":"bad"}' : text]);
    }
  });
});
