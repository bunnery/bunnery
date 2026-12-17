/**
 * Each failed request is answered with its own data and on its own response,
 * however many requests the same error object reaches: a shared connection
 * promise that rejects in a middleware, a constant or frozen exception.
 *
 * The adapter used to find the request, and the response the error is answered
 * on, on the error itself, so the last request to fail with it answered for
 * all of them. @bunnery/common's `sharedError.test.ts` covers its adapter.
 */
import type { BunRequest, BunResponse, NextFunction } from "@bunnery/common";
import type {
  ArgumentsHost,
  ExceptionFilter,
  INestApplication,
} from "@nestjs/common";
import {
  Body,
  Catch,
  Controller,
  HttpException,
  Module,
  Post,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";

/** The two requests every case sends. */
const USERS = ["alice", "bob"] as const;

/** Sends `path` to the adapter: over a socket, or through `fetch()`. */
type Send = (path: string, user: string) => Promise<Response>;

/**
 * A promise both requests wait on, rejecting with `error` once both do: the
 * shared connection of the bug.
 */
function sharedFailure(error: unknown) {
  const { promise, reject } = Promise.withResolvers<never>();
  promise.catch(() => undefined);
  let waiting = 0;
  return () => {
    waiting++;
    if (waiting === USERS.length) {
      setTimeout(() => reject(error), 5);
    }
    return promise;
  };
}

/** The user a request's body names. */
function userOf(req: BunRequest | undefined): string | undefined {
  return (req?.body as { user?: string } | undefined)?.user;
}

/** Answers with what it was given, after `wait`. */
@Catch()
class EchoFilter implements ExceptionFilter {
  constructor(
    /** The error every request fails with. */
    private readonly expected: unknown,
    /** Waited before the request is read, in an asynchronous filter. */
    private readonly wait?: () => Promise<unknown>,
  ) {}

  async catch(error: unknown, host: ArgumentsHost): Promise<void> {
    if (this.wait) {
      await this.wait();
    }
    const http = host.switchToHttp();
    const res = http.getResponse<BunResponse>();
    res.status(503).json({
      user: userOf(http.getRequest<BunRequest>()),
      sameError: error === this.expected,
      header: res.getHeader("x-user") ?? null,
    });
  }
}

/** Throws the constant error the test set. */
let constant: unknown;

@Controller("users")
class UsersController {
  @Post("ok")
  ok(@Body() body: { user: string }) {
    return body;
  }

  @Post("throws")
  async throws(): Promise<never> {
    await Bun.sleep(1);
    throw constant;
  }
}

@Module({ controllers: [UsersController] })
class UsersModule {}

/** A Nest application over `adapter`, set up by `configure` before it listens. */
async function start(
  adapter: BunHttpAdapter,
  configure: (app: INestApplication) => void,
): Promise<{ app: INestApplication; sends: Send[] }> {
  const app = await NestFactory.create(UsersModule, adapter, { logger: false });
  configure(app);
  await app.listen(0, "127.0.0.1");
  const init = (user: string) => ({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ user }),
  });
  const base = await app.getUrl();
  return {
    app,
    sends: [
      (path, user) => fetch(`${base}${path}`, init(user)),
      (path, user) => adapter.fetch(path, init(user)),
    ],
  };
}

/** Both users' POSTs to `path` at once: their answers' parsed bodies. */
async function answers(send: Send, path: string): Promise<unknown[]> {
  return Promise.all(
    USERS.map(async (user) => (await send(path, user)).json()),
  );
}

/** What {@link EchoFilter} answers each user when nothing is mixed up. */
const OWN = USERS.map((user) => ({ user, sameError: true, header: user }));

/**
 * A middleware naming the user on the response, then waiting on the shared
 * connection `connect` currently returns.
 */
function failingMiddleware(connect: () => () => Promise<never>) {
  return (req: BunRequest, res: BunResponse, next: NextFunction) => {
    res.setHeader("x-user", userOf(req) ?? "");
    connect()().catch(next);
  };
}

const ERRORS = {
  "an exception": () => new HttpException("db down", 503),
  "a frozen error": () => Object.freeze(new Error("db down")),
};

describe("one error object raised for two requests of a Nest application", () => {
  for (const [kind, make] of Object.entries(ERRORS)) {
    for (const [mode, wait] of [
      ["a filter", undefined],
      ["an asynchronous filter", () => Bun.sleep(10)],
    ] as const) {
      it(`gives ${mode} its own request and response, for ${kind}`, async () => {
        const error = make();
        let connection = sharedFailure(error);
        const { app, sends } = await start(new BunHttpAdapter(), (nest) => {
          nest.use(failingMiddleware(() => connection));
          nest.useGlobalFilters(new EchoFilter(error, wait));
        });
        try {
          for (const send of sends) {
            connection = sharedFailure(error);
            expect(await answers(send, "/users/ok")).toEqual(OWN);
          }
        } finally {
          await app.close();
        }
      });
    }
  }

  it("keeps each request's own headers on Nest's default answer", async () => {
    const error = new HttpException("db down", 503);
    let connection = sharedFailure(error);
    const { app, sends } = await start(new BunHttpAdapter(), (nest) => {
      nest.use(failingMiddleware(() => connection));
    });
    try {
      for (const send of sends) {
        connection = sharedFailure(error);
        const headers = USERS.map(async (user) => {
          const response = await send("/users/ok", user);
          return [response.status, response.headers.get("x-user")];
        });
        expect(await Promise.all(headers)).toEqual([
          [503, "alice"],
          [503, "bob"],
        ]);
      }
    } finally {
      await app.close();
    }
  });

  it("holds for a route's constant exception, together and in sequence", async () => {
    constant = new HttpException("constant", 409);
    const { app, sends } = await start(new BunHttpAdapter(), (nest) => {
      nest.useGlobalFilters(new EchoFilter(constant));
    });
    try {
      const own = USERS.map((user) => ({
        user,
        sameError: true,
        header: null,
      }));
      for (const send of sends) {
        expect(await answers(send, "/users/throws")).toEqual(own);
        for (const [index, user] of USERS.entries()) {
          const response = await send("/users/throws", user);
          expect(await response.json()).toEqual(own[index]);
        }
      }
    } finally {
      await app.close();
    }
  });

  it("holds for a request hook and runs the response hook for each request", async () => {
    const error = new HttpException("refused", 503);
    let connection = sharedFailure(error);
    const finished: (string | undefined)[] = [];
    const adapter = new BunHttpAdapter();
    const { app, sends } = await start(adapter, (nest) => {
      adapter.setOnRequestHook((_req, _res, done) => {
        connection().catch(done);
      });
      adapter.setOnResponseHook((req) => {
        finished.push(userOf(req));
      });
      nest.useGlobalFilters(new EchoFilter(error));
    });
    try {
      for (const send of sends) {
        connection = sharedFailure(error);
        finished.length = 0;
        expect(await answers(send, "/users/ok")).toEqual(
          USERS.map((user) => ({ user, sameError: true, header: null })),
        );
        await Bun.sleep(5);
        expect(finished.sort()).toEqual([...USERS]);
      }
    } finally {
      await app.close();
    }
  });

  it("holds for a before-write hook refusing both, and for what it sees of the answers", async () => {
    const error = new HttpException("leaks", 503);
    let refusal = sharedFailure(error);
    const seen: (string | undefined)[] = [];
    const adapter = new BunHttpAdapter();
    const { app, sends } = await start(adapter, (nest) => {
      adapter.addBeforeWriteHook((context) => {
        if (context.phase === "response") {
          return refusal();
        }
        seen.push(userOf(context.request));
        return undefined;
      });
      nest.useGlobalFilters(new EchoFilter(error));
    });
    try {
      for (const send of sends) {
        refusal = sharedFailure(error);
        seen.length = 0;
        expect(await answers(send, "/users/ok")).toEqual(
          USERS.map((user) => ({ user, sameError: true, header: null })),
        );
        expect(seen.sort()).toEqual([...USERS]);
      }
    } finally {
      await app.close();
    }
  });
});

describe("one error object on the bare adapter", () => {
  /** Posts both users to `/x` of a served adapter, then through `fetch()`. */
  async function bare(
    build: () => BunHttpAdapter,
    use: (send: Send) => Promise<void>,
  ): Promise<void> {
    const init = (user: string) => ({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user }),
    });
    const served = build();
    const server = await served.listen(0);
    try {
      await use((path, user) => fetch(new URL(path, server!.url), init(user)));
    } finally {
      await served.close();
    }
    const direct = build();
    await use((path, user) => direct.fetch(path, init(user)));
  }

  /** An error handler answering with the user and the raised value. */
  function echo(
    error: unknown,
    req: BunRequest,
    res: BunResponse,
    _next: NextFunction,
  ): void {
    res.status(503).json({
      user: userOf(req),
      onError: userOf((error as { req?: BunRequest }).req),
      message: (error as Error).message,
    });
  }

  it("holds for an error, a primitive, and a streamed answer", async () => {
    for (const error of [new Error("db down"), "db down"]) {
      await bare(
        () => {
          const connection = sharedFailure(error);
          const app = new BunHttpAdapter();
          app.setErrorHandler(echo);
          app.post("/x", async () => {
            await connection();
          });
          return app;
        },
        async (send) =>
          expect(await answers(send, "/x")).toEqual(
            USERS.map((user) => ({ user, onError: user, message: "db down" })),
          ),
      );
    }
    await bare(
      () => {
        const connection = sharedFailure(new Error("db down"));
        const app = new BunHttpAdapter();
        app.setErrorHandler(
          async (
            _error: unknown,
            req: BunRequest,
            res: BunResponse,
            _next: NextFunction,
          ) => {
            res.status(503).write("for ");
            await Bun.sleep(5);
            res.write(userOf(req) ?? "nobody");
            void res.end();
          },
        );
        app.post("/x", async () => {
          await connection();
        });
        return app;
      },
      async (send) => {
        const bodies = USERS.map(async (user) =>
          (await send("/x", user)).text(),
        );
        expect(await Promise.all(bodies)).toEqual(["for alice", "for bob"]);
      },
    );
  });

  it("holds without an error handler: each page keeps its own headers", async () => {
    await bare(
      () => {
        const connection = sharedFailure(new Error("db down"));
        const app = new BunHttpAdapter();
        app.post("/x", async (req, res) => {
          res.setHeader("x-user", userOf(req) ?? "");
          await connection();
        });
        return app;
      },
      async (send) => {
        const pages = USERS.map(async (user) => {
          const response = await send("/x", user);
          return [response.status, response.headers.get("x-user")];
        });
        expect(await Promise.all(pages)).toEqual([
          [500, "alice"],
          [500, "bob"],
        ]);
      },
    );
  });

  it("holds for an adapter whose request and error handling are overridden", async () => {
    class Overridden extends BunHttpAdapter {
      protected override async handleNativeRequest(
        ...[request, server]: Parameters<BunHttpAdapter["handleNativeRequest"]>
      ): Promise<Response | undefined> {
        return super.handleNativeRequest(new Request(request), server);
      }

      protected override async handleRequestError(
        error: unknown,
      ): Promise<Response> {
        await Bun.sleep(1);
        return super.handleRequestError(error);
      }
    }
    const error = Object.freeze(new Error("db down"));
    await bare(
      () => {
        const connection = sharedFailure(error);
        const app = new Overridden();
        app.setErrorHandler(echo);
        app.post("/x", async () => {
          await connection();
        });
        return app;
      },
      async (send) =>
        expect(await answers(send, "/x")).toEqual(
          USERS.map((user) => ({ user, message: "db down" })),
        ),
    );
  });

  it("does not answer a request refused before it was read with an earlier one", async () => {
    const error = Object.assign(new Error("constant"), { status: 403 });
    const app = new BunHttpAdapter();
    app.setErrorHandler(echo);
    app.addBeforeReadHook((request) => {
      if (request.headers.has("x-refuse")) {
        throw error;
      }
    });
    app.post("/x", () => {
      throw error;
    });
    const first = await app.fetch("/x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"user":"alice"}',
    });
    expect(await first.json()).toMatchObject({ user: "alice" });
    const refused = await app.fetch("/x", { headers: { "x-refuse": "1" } });
    expect(refused.status).toBe(403);
    expect(await refused.text()).not.toContain("alice");
  });
});
