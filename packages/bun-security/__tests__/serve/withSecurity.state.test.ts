/**
 * `withSecurity` records the request's state for `requestSecurity()`, as
 * bun-common's `installSecurity` does (kingsloob1/bun-node#986): the early
 * facts and decision, and whether a limit counted the request, from the
 * moment the handler is called until the request is reported to
 * `complete()`. Each request sees its own state, a refused or unchecked one
 * none, and none is kept once the handler has answered.
 */
import { BunRouter } from "@kingsleyweb/bun-common";
import type { BunRequest } from "@kingsleyweb/bun-common";
import { afterAll, describe, expect, it } from "bun:test";
import { requestSecurity, securityMiddleware } from "../../lib/http/index";
import type { RequestSecurity } from "../../lib/http/index";
import { createSecurity } from "../../lib/index";
import type { Decision, Security, SecurityPolicy } from "../../lib/index";
import { withSecurity } from "../../lib/serve/index";
import type { WithSecurityOptions } from "../../lib/serve/index";

/** Every preset that would count a request, off. */
const NO_PRESETS = {
  "per-ip": false,
  "per-user": false,
  not_found_per_minute: false,
  "login.account": false,
  "login.ip": false,
  "login.ip-failures": false,
  "login.ip-failures-ban": false,
  "login.failure-rate": false,
} as const satisfies SecurityPolicy["presets"];

/** A synchronous engine (the default memory store) under `policy`. */
const engine = (policy: SecurityPolicy) =>
  createSecurity<Request>({
    policy,
    secret: "a-test-secret-of-at-least-thirty-two-bytes",
    logger: () => {},
  });

/** `real`, with `own` in place of the members it names. */
function overriding<T extends Security<Request> | Security<BunRequest>>(
  real: T,
  own: Partial<Pick<T, "evaluate" | "complete">>,
): T {
  return new Proxy(real, {
    get(target, key) {
      if (key === "evaluate" && own.evaluate) return own.evaluate;
      if (key === "complete" && own.complete) return own.complete;
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** `real`, deciding every request with `evaluate`. */
const deciding = (
  real: Security<Request>,
  evaluate: Security<Request>["evaluate"],
): Security<Request> => overriding(real, { evaluate });

/** A server stand-in whose every request comes from `address`. */
const from = (address: string) => ({ requestIP: () => ({ address }) });

/** Servers to stop after the file. */
const servers: Bun.Server<undefined>[] = [];
afterAll(async () => {
  await Promise.all(servers.map((server) => server.stop(true)));
});

describe("withSecurity records requestSecurity() (#986)", () => {
  it("on a real Bun.serve: the handler sees the decision, the facts and counted", async () => {
    // The issue's reproduction: the per-ip preset counts every request but
    // a loopback one (the internal list's), so the list is off here.
    let seen: RequestSecurity | undefined | "not called" = "not called";
    const policy: SecurityPolicy = {
      internal: false,
      presets: { "per-ip": true },
    };
    const server = Bun.serve({
      port: 0,
      fetch: withSecurity(engine(policy), (request) => {
        seen = requestSecurity(request);
        return new Response("ok");
      }),
    });
    servers.push(server);
    const answer = await fetch(`http://127.0.0.1:${server.port}/x?y=1`);
    expect(answer.status).toBe(200);
    const state = seen as RequestSecurity | undefined | "not called";
    if (state === undefined || state === "not called") {
      throw new Error(`requestSecurity(request) was ${String(state)}`);
    }
    expect(state.counted).toBe(true);
    expect(state.decision?.action).toBe("allow");
    expect(state.facts?.path).toBe("/x");
    // The dual-stack listener reports the IPv4 client mapped.
    expect(state.facts?.client).toMatch(/127\.0\.0\.1$/);
    // A plain Bun.serve has no routes: neither a profile nor a match.
    expect(state.profile).toBeUndefined();
    expect(state.routeMatched).toBeUndefined();
    expect(Object.isFrozen(state)).toBe(true);
  });

  it("counted is false for a request bun-security only checked", async () => {
    let seen: RequestSecurity | undefined;
    const handler = withSecurity(
      engine({
        presets: NO_PRESETS,
        lists: [{ ip: "203.0.113.9", action: "block" }],
      }),
      (request) => {
        seen = requestSecurity(request);
        return new Response("ok");
      },
    );
    await handler(new Request("http://x.test/"), from("198.51.100.7"));
    expect(seen?.counted).toBe(false);
    expect(seen?.decision?.action).toBe("allow");
  });

  it("reports the profile the option names, in the state and its facts", async () => {
    let seen: RequestSecurity | undefined;
    const handler = withSecurity(
      engine({ presets: NO_PRESETS }),
      (request) => {
        seen = requestSecurity(request);
        return new Response("ok");
      },
      {
        profile: (request) =>
          new URL(request.url).pathname === "/login" ? "login" : undefined,
      },
    );
    await handler(new Request("http://x.test/login"), from("198.51.100.7"));
    expect(seen?.profile).toBe("login");
    expect(seen?.facts?.profile).toBe("login");
    await handler(new Request("http://x.test/other"), from("198.51.100.7"));
    expect(seen?.profile).toBeUndefined();
  });

  it("keeps nothing once the handler has answered: sync, async, thrown and rejected", async () => {
    const security = engine({ presets: { "per-ip": true } });
    const during: (boolean | undefined)[] = [];
    const answers: Record<
      string,
      (request: Request) => Response | Promise<Response>
    > = {
      sync: () => new Response("ok"),
      async: async () => {
        await Bun.sleep(1);
        return new Response("ok");
      },
      thrown: () => {
        throw new Error("the handler failed");
      },
      rejected: async () => {
        await Bun.sleep(1);
        throw new Error("the handler failed");
      },
    };
    for (const [kind, answer] of Object.entries(answers)) {
      const request = new Request(`http://x.test/${kind}`);
      const handler = withSecurity(security, (req: Request) => {
        during.push(requestSecurity(req)?.counted);
        return answer(req);
      });
      try {
        await handler(request, from("198.51.100.7"));
      } catch {
        // The handler's own error reaches the caller; the state must not outlive it.
      }
      expect({ kind, after: requestSecurity(request) }).toEqual({
        kind,
        after: undefined,
      });
    }
    expect(during).toEqual([true, true, true, true]);
  });

  it("each request sees its own state, concurrently", async () => {
    const security = engine({ presets: NO_PRESETS });
    const handler = withSecurity(security, async (request: Request) => {
      const before = requestSecurity(request)?.facts?.path;
      await Bun.sleep(5);
      const after = requestSecurity(request)?.facts?.path;
      return Response.json({ before, after });
    });
    const paths = ["/a", "/b", "/c", "/d"];
    const answers = await Promise.all(
      paths.map((path) =>
        handler(new Request(`http://x.test${path}`), from("198.51.100.7")),
      ),
    );
    expect(await Promise.all(answers.map((answer) => answer.json()))).toEqual(
      paths.map((path) => ({ before: path, after: path })),
    );
  });

  it("the same Request handled twice at once: the first to finish leaves the second's state", async () => {
    // An app (or a test) can hand one Request to the handler twice. The
    // first call's cleanup must not remove the state the second recorded.
    const security = engine({ presets: NO_PRESETS });
    const request = new Request("http://x.test/twice");
    const gates = [
      Promise.withResolvers<void>(),
      Promise.withResolvers<void>(),
    ];
    const seen: (Decision | undefined)[] = [];
    let calls = 0;
    const handler = withSecurity(security, async (req: Request) => {
      const gate = gates[calls++];
      await gate?.promise;
      seen.push(requestSecurity(req)?.decision);
      return new Response("ok");
    });
    const first = handler(request, from("198.51.100.7"));
    const second = handler(request, from("198.51.100.7"));
    gates[0]?.resolve();
    await first;
    gates[1]?.resolve();
    await second;
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBeDefined();
    expect(requestSecurity(request)).toBeUndefined();
  });

  it("holds the state through a delay decision", async () => {
    const real = engine({ presets: NO_PRESETS });
    const delay: Decision = {
      action: "delay",
      delayMs: 5,
      hits: [],
      tags: [],
      risk: 0,
      subject: {},
    };
    let seen: RequestSecurity | undefined;
    const handler = withSecurity(
      deciding(real, () => delay),
      (request) => {
        seen = requestSecurity(request);
        return new Response("ok");
      },
    );
    const request = new Request("http://x.test/slow");
    await handler(request, from("198.51.100.7"));
    expect(seen?.decision).toBe(delay);
    expect(requestSecurity(request)).toBeUndefined();
  });

  it("records nothing for a refused request, nor for one the engine could not check", async () => {
    const refusing = withSecurity(
      engine({
        presets: NO_PRESETS,
        lists: [{ ip: "198.51.100.7", action: "block" }],
      }),
      () => new Response("never"),
    );
    const refused = new Request("http://x.test/");
    const answer = await refusing(refused, from("198.51.100.7"));
    expect(answer.status).toBe(403);
    expect(requestSecurity(refused)).toBeUndefined();

    // As under installSecurity: a request the engine failed on has no state.
    const real = engine({ presets: NO_PRESETS });
    let seen: RequestSecurity | undefined | "not called" = "not called";
    const options: WithSecurityOptions = { logger: () => {} };
    const failing = withSecurity(
      deciding(real, () => {
        throw new Error("an engine bug");
      }),
      (request) => {
        seen = requestSecurity(request);
        return new Response("ok");
      },
      options,
    );
    await failing(new Request("http://x.test/"), from("198.51.100.7"));
    expect(seen).toBeUndefined();
  });

  it("a securityMiddleware of another engine inside it builds on its own state, not withSecurity's", async () => {
    // withSecurity around a bun-common router's fetch, the router guarded by
    // a second engine: the route stage completes its decision with its own
    // engine, never with withSecurity's.
    const completed: Decision[] = [];
    const inner = createSecurity<BunRequest>({
      policy: { presets: NO_PRESETS },
      logger: () => {},
    });
    const recording = overriding(inner, {
      complete: (facts, decision, outcome) => {
        completed.push(decision);
        return inner.complete(facts, decision, outcome);
      },
    });
    const router = new BunRouter();
    router.use(securityMiddleware(recording, { logger: () => {}, router }));
    let seen: RequestSecurity | undefined;
    router.get("/r", (req, res) => {
      seen = requestSecurity(req);
      res.send("r");
    });
    const handler = withSecurity(engine({ presets: NO_PRESETS }), (request) =>
      router.fetch(request),
    );
    const answer = await handler(
      new Request("http://x.test/r"),
      from("198.51.100.7"),
    );
    expect(answer.status).toBe(200);
    expect(seen?.facts?.routeKey).toBe("GET /r");
    expect(seen?.decision).toBeDefined();
    expect(completed).toContain(seen?.decision as Decision);
  });
});
