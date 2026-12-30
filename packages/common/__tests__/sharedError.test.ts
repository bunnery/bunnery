/**
 * Each failed request is answered with its own data, however many requests the
 * same error object reaches: a shared connection promise that rejects, a
 * constant error every handler throws, a frozen one.
 *
 * The adapter used to find the request on the error (`error.req`), so the last
 * request to fail with it answered for all of them. Every case here runs two
 * requests whose answers must differ.
 */
import type { FetchInit } from "../lib/BunRouter";
import type { BeforeWriteContext } from "../lib/BunHttpAdapter";
import type { BunRequest } from "../lib/BunRequest";
import type { LogEvent } from "../lib/logging";
import type { RouterErrorMiddlewareHandler } from "../lib/types/general";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { BunRouter } from "../lib/BunRouter";
import { BunWebSocket } from "../lib/BunWebSocket";
import { createTestLogger } from "../lib/logging";

/** The two requests every case sends. */
const USERS = ["alice", "bob"] as const;

/** Sends `path` to an adapter: over a socket, or through `fetch()`. */
type Send = (path: string, init?: FetchInit) => Promise<Response>;

/** A JSON POST of `{ user }`. */
function post(user: string): FetchInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ user }),
  };
}

/**
 * A promise both requests wait on, rejecting with `error` once both do: the
 * shared connection of the bug.
 */
function sharedFailure(error: unknown, waiters = USERS.length) {
  const { promise, reject } = Promise.withResolvers<never>();
  promise.catch(() => undefined);
  let waiting = 0;
  return () => {
    waiting++;
    if (waiting === waiters) {
      setTimeout(() => reject(error), 5);
    }
    return promise;
  };
}

/** Runs `use` with `app` behind a real server, then through `fetch()`. */
async function throughBoth(
  build: () => BunHttpAdapter,
  use: (send: Send) => Promise<void>,
): Promise<void> {
  const served = build();
  await served.listen(0);
  try {
    await use((path, init) => fetch(`${served.url}${path}`, init));
  } finally {
    await served.close();
  }
  const direct = build();
  await use((path, init) => direct.fetch(path, init));
}

/** Both users' POSTs to `path` at once: their answers' parsed bodies. */
async function answers(send: Send, path = "/x"): Promise<unknown[]> {
  return Promise.all(
    USERS.map(async (user) => (await send(path, post(user))).json()),
  );
}

/** What an error handler saw, sent back to the client it answers. */
function echo(
  expected: unknown,
  wait?: () => Promise<unknown>,
): RouterErrorMiddlewareHandler {
  const answer: RouterErrorMiddlewareHandler = (error, req, res, _next) => {
    res.status(503).json({
      user: (req.body as { user: string }).user,
      sameError: error === expected,
      onError: ((error as { req?: BunRequest }).req?.body as { user?: string })
        ?.user,
    });
  };
  return wait === undefined
    ? answer
    : async (error, req, res, next) => {
        await wait();
        void answer(error, req, res, next);
      };
}

/** What {@link echo} answers each user when nothing is mixed up. */
const OWN = USERS.map((user) => ({ user, sameError: true, onError: user }));

describe("one error object raised for two requests at once", () => {
  for (const [kind, wait] of [
    ["a synchronous", undefined],
    ["an asynchronous", () => Bun.sleep(10)],
  ] as const) {
    it(`gives ${kind} error handler its own request`, async () => {
      await throughBoth(
        () => {
          const error = new Error("db down");
          const connection = sharedFailure(error);
          const app = new BunHttpAdapter();
          app.setErrorHandler(echo(error, wait));
          app.post("/x", async () => {
            await connection();
          });
          return app;
        },
        async (send) => expect(await answers(send)).toEqual(OWN),
      );
    });
  }

  it("holds for an error handler that streams its answer", async () => {
    await throughBoth(
      () => {
        const connection = sharedFailure(new Error("db down"));
        const app = new BunHttpAdapter();
        app.setErrorHandler((async (_error, req, res, _next) => {
          res.status(503).write("for ");
          await Bun.sleep(5);
          res.write((req.body as { user: string }).user);
          void res.end();
        }) satisfies RouterErrorMiddlewareHandler);
        app.post("/x", async () => {
          await connection();
        });
        return app;
      },
      async (send) => {
        const bodies = USERS.map(async (user) =>
          (await send("/x", post(user))).text(),
        );
        expect(await Promise.all(bodies)).toEqual(["for alice", "for bob"]);
      },
    );
  });

  it("holds for a mounted router's routes and for next(error)", async () => {
    await throughBoth(
      () => {
        const error = new Error("db down");
        const connection = sharedFailure(error);
        const users = new BunRouter();
        users.post("/x", (_req, _res, next) => {
          connection().catch(next);
        });
        const app = new BunHttpAdapter();
        app.use("/users", users);
        app.setErrorHandler(echo(error));
        return app;
      },
      async (send) => expect(await answers(send, "/users/x")).toEqual(OWN),
    );
  });

  it("holds for a router whose handle() is overridden", async () => {
    class Traced extends BunHttpAdapter {
      override handle(
        ...args: Parameters<BunHttpAdapter["handle"]>
      ): ReturnType<BunHttpAdapter["handle"]> {
        return super.handle(...args);
      }
    }
    await throughBoth(
      () => {
        const error = new Error("db down");
        const connection = sharedFailure(error);
        const app = new Traced();
        app.setErrorHandler(echo(error));
        app.post("/x", async () => {
          await connection();
        });
        return app;
      },
      async (send) => expect(await answers(send)).toEqual(OWN),
    );
  });

  it("holds for a frozen error, whose handlers used not to run", async () => {
    await throughBoth(
      () => {
        const error = Object.freeze(new Error("constant"));
        const connection = sharedFailure(error);
        const app = new BunHttpAdapter();
        app.setErrorHandler(echo(error));
        app.post("/x", async () => {
          await connection();
        });
        app.post("/sync", () => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error -- the object under test need not be an `Error`
          throw error;
        });
        return app;
      },
      async (send) => {
        // A frozen error takes no `req`; the handler's argument has it.
        const own = USERS.map((user) => ({ user, sameError: true }));
        expect(await answers(send)).toEqual(own);
        expect(await answers(send, "/sync")).toEqual(own);
      },
    );
  });

  it("holds for a primitive, wrapped in an Error for each request", async () => {
    await throughBoth(
      () => {
        const connection = sharedFailure("plain string");
        const app = new BunHttpAdapter();
        app.setErrorHandler(((error, req, res, _next) => {
          res.status(503).json({
            user: (req.body as { user: string }).user,
            message: (error as Error).message,
          });
        }) satisfies RouterErrorMiddlewareHandler);
        app.post("/x", async () => {
          await connection();
        });
        return app;
      },
      async (send) =>
        expect(await answers(send)).toEqual(
          USERS.map((user) => ({ user, message: "plain string" })),
        ),
    );
  });

  it("gives the before-write hooks each answer's own request", async () => {
    await throughBoth(
      () => {
        const connection = sharedFailure(new Error("db down"));
        const app = new BunHttpAdapter();
        app.addBeforeWriteHook((check: BeforeWriteContext) => {
          const body = check.req?.body as { user?: string } | undefined;
          check.response.headers.set("x-user", `${check.phase} ${body?.user}`);
        });
        app.post("/x", async () => {
          await connection();
        });
        return app;
      },
      async (send) => {
        const headers = USERS.map(async (user) =>
          (await send("/x", post(user))).headers.get("x-user"),
        );
        expect(await Promise.all(headers)).toEqual([
          "error alice",
          "error bob",
        ]);
      },
    );
  });

  it("refuses each response with the same error from a before-write hook", async () => {
    await throughBoth(
      () => {
        const error = new Error("leaks");
        const refusal = sharedFailure(error);
        const app = new BunHttpAdapter();
        app.addBeforeWriteHook((check) =>
          check.phase === "response" ? refusal() : undefined,
        );
        app.setErrorHandler(echo(error));
        app.post("/x", (_req, res) => {
          // An open stream: refused as it opens, before its first byte.
          res.write("secret");
        });
        return app;
      },
      async (send) => expect(await answers(send)).toEqual(OWN),
    );
  });
});

describe("one error object, without an error handler", () => {
  const { logger, events } = createTestLogger();
  let previous: string | undefined;
  beforeEach(() => {
    // The adapters stay quiet under NODE_ENV=test, as Express does.
    previous = Bun.env.NODE_ENV;
    Bun.env.NODE_ENV = "development";
  });
  afterEach(() => {
    Bun.env.NODE_ENV = previous;
  });

  it("logs each request's own method and path, and answers GET with a page", async () => {
    await throughBoth(
      () => {
        events.length = 0;
        const connection = sharedFailure(new Error("db down"));
        const app = new BunHttpAdapter();
        app.setLogger(logger);
        app.get("/:user", async () => {
          await connection();
        });
        return app;
      },
      async (send) => {
        const [page] = await Promise.all([
          send("/alice").then((response) => response.text()),
          send("/bob", { method: "HEAD" }),
        ]);
        expect(page).toContain("Internal Server Error");
        expect(requests(events).sort()).toEqual(["GET /alice", "HEAD /bob"]);
      },
    );
  });

  /** `METHOD path` of each unhandled-error log line. */
  function requests(logged: LogEvent[]): string[] {
    return logged.map(
      ({ fields }) =>
        `${String(fields?.method)} ${String(fields?.path ?? fields?.url)}`,
    );
  }

  it("logs each request's own URL on a BunWebSocket's dedicated server", async () => {
    events.length = 0;
    const connection = sharedFailure(new Error("db down"));
    const router = new BunRouter({ logger });
    router.get("/:user", async () => {
      await connection();
    });
    const socket = new BunWebSocket({
      newInstance: true,
      router,
      listen: { port: 0 },
    });
    try {
      const statuses = USERS.map(async (user) => {
        const url = `http://127.0.0.1:${socket.port}/${user}`;
        const response = await fetch(url);
        return [response.status, await response.text()];
      });
      expect(await Promise.all(statuses)).toEqual([
        [500, "Internal Server Error"],
        [500, "Internal Server Error"],
      ]);
      expect(requests(events).sort()).toEqual(["GET /alice", "GET /bob"]);
    } finally {
      socket.killServer(socket.getServer());
    }
  });

  it("never names another request to a dedicated server's own error callback", async () => {
    const connection = sharedFailure(new Error("db down"));
    const router = new BunRouter({ logger });
    router.get("/shared/:user", async () => {
      await connection();
    });
    router.get("/own/:user", () => {
      throw new Error("mine");
    });
    const seen: (string | undefined)[] = [];
    const socket = new BunWebSocket({
      newInstance: true,
      router,
      listen: { port: 0 },
      serverOptions: {
        async error(error) {
          await Bun.sleep(5);
          seen.push((error as { req?: BunRequest }).req?.path);
          return new Response("mine", { status: 500 });
        },
      },
    });
    const get = async (path: string) =>
      (await fetch(`http://127.0.0.1:${socket.port}${path}`)).text();
    try {
      await Promise.all([get("/shared/alice"), get("/shared/bob")]);
      // Bun hands the callback the error alone, which fits both.
      expect(seen).toEqual([undefined, undefined]);
      seen.length = 0;
      await get("/own/alice");
      expect(seen).toEqual(["/own/alice"]);
    } finally {
      socket.killServer(socket.getServer());
    }
  });
});

describe("one error object raised for one request after another", () => {
  it("keeps error.req readable after the answer, until a second request raises it", async () => {
    const error: Error & { req?: BunRequest } = new Error("constant");
    const app = new BunHttpAdapter();
    app.get("/:user", () => {
      throw error;
    });
    await app.fetch("/alice");
    expect(error.req?.path).toBe("/alice");
    expect(Object.keys(error)).not.toContain("req");
    await app.fetch("/bob");
    expect(error.req).toBeUndefined();
  });

  it("answers each with its own request, a later look at error.req included", async () => {
    await throughBoth(
      () => {
        const error = new Error("constant");
        const app = new BunHttpAdapter();
        const late: (string | undefined)[] = [];
        app.setErrorHandler(((raised, req, res, _next) => {
          void echo(error)(raised, req, res, _next);
          // An audit written after the answer, once the next request failed.
          setTimeout(() => {
            const carried = (raised as { req?: BunRequest }).req;
            late.push((carried?.body as { user?: string } | undefined)?.user);
          }, 30);
        }) satisfies RouterErrorMiddlewareHandler);
        app.post("/x", () => {
          throw error;
        });
        app.get("/late", async (_req, res) => {
          await Bun.sleep(60);
          res.json(late);
        });
        return app;
      },
      async (send) => {
        for (const [index, user] of USERS.entries()) {
          const response = await send("/x", post(user));
          expect(await response.json()).toEqual(OWN[index]);
        }
        expect(await (await send("/late")).json()).toEqual([...USERS]);
      },
    );
  });

  it("does not answer a request refused before it was read with an earlier one", async () => {
    await throughBoth(
      () => {
        const error = Object.assign(new Error("constant"), { status: 403 });
        const app = new BunHttpAdapter();
        app.addBeforeReadHook((request) => {
          if (request.headers.has("x-refuse")) {
            throw error;
          }
        });
        app.setErrorHandler(echo(error));
        app.post("/x", () => {
          throw error;
        });
        return app;
      },
      async (send) => {
        expect(await (await send("/x", post("alice"))).json()).toEqual(OWN[0]);
        const refused = await send("/x", { headers: { "x-refuse": "1" } });
        // No BunRequest exists yet, so no handler runs: the final page.
        expect(refused.status).toBe(403);
        expect(await refused.text()).not.toContain("alice");
      },
    );
  });
});

describe("an adapter whose request or error handling is overridden", () => {
  /** Sees every error on its way out, and forwards a copy of the request. */
  class Overridden extends BunHttpAdapter {
    readonly seen: unknown[] = [];

    protected override async handleNativeRequest(
      request: Request,
      server: Parameters<BunHttpAdapter["handleNativeRequest"]>[1],
    ): Promise<Response | undefined> {
      try {
        return await super.handleNativeRequest(new Request(request), server);
      } catch (error) {
        this.seen.push(error, (error as { req?: BunRequest }).req?.body);
        throw error;
      }
    }

    protected override async handleRequestError(
      error: unknown,
    ): Promise<Response> {
      this.seen.push(error);
      await Bun.sleep(1);
      return super.handleRequestError(error);
    }
  }

  for (const [kind, error] of [
    ["an extensible", new Error("db down")],
    ["a frozen", Object.freeze(new Error("db down"))],
  ] as const) {
    it(`sees the error itself, and answers each request with its own data, for ${kind} error`, async () => {
      const frozen = Object.isFrozen(error);
      let app!: Overridden;
      await throughBoth(
        () => {
          const connection = sharedFailure(error);
          app = new Overridden();
          app.setErrorHandler(echo(error));
          app.post("/x", async () => {
            await connection();
          });
          return app;
        },
        async (send) => {
          expect(await answers(send)).toEqual(
            OWN.map((own) =>
              frozen ? { user: own.user, sameError: true } : own,
            ),
          );
          const errors = app.seen.filter((value) => value instanceof Error);
          expect(errors).toEqual([error, error, error, error]);
          expect(new Set(errors).size).toBe(1);
          const bodies = app.seen.filter((value) => !(value instanceof Error));
          expect(bodies).toEqual(
            frozen
              ? [undefined, undefined]
              : expect.arrayContaining([{ user: "alice" }, { user: "bob" }]),
          );
        },
      );
    });
  }

  it("keeps serving through an overridden serveNativeRequest", async () => {
    class Served extends BunHttpAdapter {
      protected override serveNativeRequest(
        ...args: Parameters<BunHttpAdapter["serveNativeRequest"]>
      ): ReturnType<BunHttpAdapter["serveNativeRequest"]> {
        return super.serveNativeRequest(...args);
      }
    }
    await throughBoth(
      () => {
        const error = new Error("db down");
        const connection = sharedFailure(error);
        const app = new Served();
        app.setErrorHandler(echo(error));
        app.post("/x", async () => {
          await connection();
        });
        return app;
      },
      async (send) => expect(await answers(send)).toEqual(OWN),
    );
  });
});

describe("error.req", () => {
  it("is the request, non-enumerable, and can be replaced", async () => {
    const app = new BunHttpAdapter();
    const seen: unknown[] = [];
    app.setErrorHandler(((error, req, res, _next) => {
      const raised = error as { req?: unknown };
      seen.push(raised.req === req, Object.keys(raised));
      raised.req = "mine";
      seen.push(raised.req, Object.keys(raised));
      void res.end();
    }) satisfies RouterErrorMiddlewareHandler);
    app.get("/x", () => {
      throw new Error("x");
    });
    await app.fetch("/x");
    expect(seen).toEqual([true, [], "mine", []]);
  });

  it("is the request in a router's own error handlers too", async () => {
    await throughBoth(
      () => {
        const error = new Error("constant");
        const app = new BunHttpAdapter();
        app.post("/x", () => {
          throw error;
        });
        app.use(echo(error));
        return app;
      },
      async (send) => {
        for (const user of USERS) {
          expect(await (await send("/x", post(user))).json()).toEqual({
            user,
            sameError: true,
            onError: user,
          });
        }
      },
    );
  });

  /**
   * An error handler that assigns `error.req` for alice alone (what an
   * error-reporting library tagging the error does), then answers what it
   * reads back, before and after its own assignment and once alice's is in.
   */
  function tagging(
    alicesTurn: ReturnType<typeof Promise.withResolvers<void>>,
  ): RouterErrorMiddlewareHandler {
    return async (error, req, res, _next) => {
      const raised = error as { req?: unknown };
      const user = (req.body as { user: string }).user;
      const before = raised.req === req;
      if (user === "alice") {
        raised.req = "tagged-by-alice";
        alicesTurn.resolve();
      } else {
        await alicesTurn.promise;
      }
      const after = raised.req;
      res.status(503).json({
        user,
        before,
        after: after === req ? "own request" : after,
      });
    };
  }

  /** What {@link tagging} answers each user when nothing is mixed up. */
  const TAGGED = [
    { user: "alice", before: true, after: "tagged-by-alice" },
    { user: "bob", before: true, after: "own request" },
  ];

  it("an assignment in one request's error handling is that request's alone", async () => {
    await throughBoth(
      () => {
        const error = new Error("db down");
        const connection = sharedFailure(error);
        const app = new BunHttpAdapter();
        app.setErrorHandler(tagging(Promise.withResolvers<void>()));
        app.post("/x", async () => {
          await connection();
        });
        return app;
      },
      async (send) => expect(await answers(send)).toEqual(TAGGED),
    );
  });

  it("holds in a router's own error handlers, and for every later request", async () => {
    await throughBoth(
      () => {
        const error = new Error("constant");
        const app = new BunHttpAdapter();
        app.post("/x", () => {
          throw error;
        });
        app.post("/later", () => {
          throw error;
        });
        app.use("/x", tagging(Promise.withResolvers<void>()));
        app.use("/later", ((err, req, res, _next) => {
          res.status(503).json({ own: (err as { req?: unknown }).req === req });
        }) satisfies RouterErrorMiddlewareHandler);
        return app;
      },
      async (send) => {
        expect(await answers(send)).toEqual(TAGGED);
        expect(await (await send("/later", post("carol"))).json()).toEqual({
          own: true,
        });
      },
    );
  });

  it("carries from a router's error handler to the adapter's for the same request", async () => {
    const error = new Error("constant");
    const app = new BunHttpAdapter();
    const seen: unknown[] = [];
    app.get("/x", () => {
      throw error;
    });
    app.use(((err, _req, _res, next) => {
      (err as { req?: unknown }).req = "tagged";
      next(err as Error);
    }) satisfies RouterErrorMiddlewareHandler);
    app.setErrorHandler(((err, _req, res, _next) => {
      seen.push((err as { req?: unknown }).req);
      void res.status(500).end();
    }) satisfies RouterErrorMiddlewareHandler);
    await app.fetch("/x");
    await app.fetch("/x");
    expect(seen).toEqual(["tagged", "tagged"]);
  });

  it("an assignment outside any request's handling is read back there", async () => {
    const error: Error & { req?: unknown } = new Error("constant");
    const app = new BunHttpAdapter();
    app.get("/:user", () => {
      throw error;
    });
    await app.fetch("/alice");
    error.req = "set later";
    expect(error.req).toBe("set later");
    expect(Object.keys(error)).not.toContain("req");
  });
});
