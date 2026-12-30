import type { BunRouterOptions } from "../lib/BunHttpAdapter";
import type {
  RouterHandler as HandlerFn,
  RouterErrorMiddlewareHandler,
} from "../lib/types/general";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { z } from "zod";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { BunRouter } from "../lib/BunRouter";
import { createTestLogger } from "../lib/logging";
import { Reply, reply } from "../lib/reply";
import { variants } from "../lib/responseBodies";
import { ResponseValidationError } from "../lib/responseValidation";
import { returns } from "../lib/returnValues";

/** What a route handler may return. */
type HandlerResult = ReturnType<HandlerFn>;

/**
 * The rest of a returned answer: `reply()`'s options (`headers`, `type`,
 * `variant`), `reply.redirect()`, and the statuses HTTP defines without a
 * body. Each answer is checked served and through the socket-free `fetch()`,
 * for `GET` and `HEAD`; the option checks run under a `returns()` table's
 * `responseValidation: "error"` with a cast past the types as the negative
 * control. The compile-time side is `returnsVariants.type-test.ts`.
 */

const User = z.object({ id: z.string() });
const user = { id: "1" };

/** What a request got: its status, its headers named in `names`, and its body. */
interface Answer {
  status: number;
  headers: Record<string, string | null>;
  body: string;
}

/** A response's status, the headers named, and its body. */
async function read(
  response: Response,
  names: readonly string[],
): Promise<Answer> {
  return {
    status: response.status,
    headers: Object.fromEntries(
      names.map((name) => [name, response.headers.get(name)]),
    ),
    body: await response.text(),
  };
}

/** One route: its handler, the headers to compare, and what it must send. */
interface Case {
  handler: () => HandlerResult;
  names: readonly string[];
  sends: Answer;
}

const CASES: Record<string, Case> = {
  "headers, by any letter case": {
    handler: () =>
      reply(201, user, {
        headers: { Location: "/users/1", "X-Trace": ["a", "b"] },
      }),
    names: ["location", "x-trace", "content-type"],
    sends: {
      status: 201,
      headers: {
        location: "/users/1",
        "x-trace": "a, b",
        "content-type": "application/json;charset=utf-8",
      },
      body: '{"id":"1"}',
    },
  },
  "a media type for a string": {
    handler: () => reply(200, "a,b\n1,2", { type: "text/csv" }),
    names: ["content-type"],
    sends: {
      status: 200,
      headers: { "content-type": "text/csv; charset=utf-8" },
      body: "a,b\n1,2",
    },
  },
  "a media type for JSON": {
    handler: () =>
      reply(404, { title: "missing" }, { type: "application/problem+json" }),
    names: ["content-type"],
    sends: {
      status: 404,
      headers: { "content-type": "application/problem+json; charset=utf-8" },
      body: '{"title":"missing"}',
    },
  },
  "the type option wins over a content-type header": {
    handler: () =>
      reply(200, "x", {
        headers: { "content-type": "text/html" },
        type: "text/csv",
      }),
    names: ["content-type"],
    sends: {
      status: 200,
      headers: { "content-type": "text/csv; charset=utf-8" },
      body: "x",
    },
  },
  "headers on a bodiless reply": {
    handler: () => reply(429, undefined, { headers: { "retry-after": "30" } }),
    names: ["retry-after"],
    sends: { status: 429, headers: { "retry-after": "30" }, body: "" },
  },
  "a 204": {
    handler: () => reply(204),
    names: ["content-type"],
    sends: { status: 204, headers: { "content-type": null }, body: "" },
  },
  "a 304 with an ETag": {
    handler: () => reply(304, null, { headers: { etag: '"v1"' } }),
    names: ["etag"],
    sends: { status: 304, headers: { etag: '"v1"' }, body: "" },
  },
  "a body given to a 204 past the types is not sent": {
    handler: () => reply(204, { ok: true } as never),
    names: ["content-type"],
    sends: { status: 204, headers: { "content-type": null }, body: "" },
  },
  "a redirect, 302 by default": {
    handler: () => reply.redirect("/new"),
    names: ["location"],
    sends: {
      status: 302,
      headers: { location: "/new" },
      body: "Found. Redirecting to /new",
    },
  },
  "a redirect with a status, its location encoded as Express encodes it": {
    handler: () => reply.redirect("/a b?q=ü", 308),
    names: ["location"],
    sends: {
      status: 308,
      headers: { location: "/a%20b?q=%C3%BC" },
      body: "Permanent Redirect. Redirecting to /a%20b?q=%C3%BC",
    },
  },
};

let app: BunHttpAdapter;
let port: number;

/** The route of case `name`. */
const pathOf = (name: string) => `/case-${Object.keys(CASES).indexOf(name)}`;

beforeAll(async () => {
  app = new BunHttpAdapter(0, { logger: createTestLogger().logger });
  for (const [name, { handler }] of Object.entries(CASES)) {
    app.get(pathOf(name), returns(handler));
  }
  port = Number((await app.listen(0)).port);
});

afterAll(async () => {
  await app.close();
});

/** `path`'s answer to `method`, served and through `fetch()`. */
async function answers(
  path: string,
  method: "GET" | "HEAD",
  names: readonly string[],
) {
  return {
    served: await read(
      await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        redirect: "manual",
      }),
      names,
    ),
    fetch: await read(await app.fetch(path, { method }), names),
  };
}

describe("reply()'s options and reply.redirect(): what is sent", () => {
  for (const [name, { names, sends }] of Object.entries(CASES)) {
    it(name, async () => {
      const get = await answers(pathOf(name), "GET", names);
      expect(get.served).toEqual(sends);
      expect(get.fetch).toEqual(sends);
      const head = await answers(pathOf(name), "HEAD", names);
      expect(head.served).toEqual({ ...sends, body: "" });
      expect(head.fetch).toEqual({ ...sends, body: "" });
    });
  }

  it("names a variant: res.variant() is called with it", async () => {
    const router = new BunRouter({ responseValidation: "error" });
    router.get(
      "/view",
      returns(
        {
          200: variants(
            {
              admin: {
                content: {
                  "application/json": z.object({
                    id: z.string(),
                    secret: z.string(),
                  }),
                },
              },
              user: { content: { "application/json": User } },
            },
            { by: { header: "x-view" } },
          ),
        },
        () => reply(200, { id: "1", secret: "s" }, { variant: "admin" }),
      ),
    );
    const response = await router.fetch("/view");
    expect(response.status).toBe(200);
    // The variant's discriminant, which the router fills for the named variant.
    expect(response.headers.get("x-view")).toBe("admin");
    expect(await response.json()).toEqual({ id: "1", secret: "s" });
  });
});

/** Renders a refused response as a 500 naming its first issue. */
const renderRefusal = ((error: unknown, _req, res, _next) => {
  res.status(500).json({
    refused:
      error instanceof ResponseValidationError
        ? error.issues[0]?.message
        : String(error),
  });
}) satisfies RouterErrorMiddlewareHandler;

/** A router under `responseValidation: "error"` with `register`'s routes and {@link renderRefusal}. */
function checked(
  register: (router: BunRouter) => void,
  options: BunRouterOptions = {},
): BunRouter {
  const router = new BunRouter({ responseValidation: "error", ...options });
  register(router);
  router.use(renderRefusal);
  return router;
}

describe("reply()'s options under a returns() table's check", () => {
  const created = {
    201: {
      headers: z.object({ location: z.string() }),
      content: { "application/json": User },
    },
  };

  it("a declared header given passes", async () => {
    const router = checked((r) => {
      r.post(
        "/users",
        returns(created, () =>
          reply(201, user, { headers: { location: "/users/1" } }),
        ),
      );
    });
    const response = await router.fetch("/users", { method: "POST" });
    expect(response.status).toBe(201);
    expect(response.headers.get("location")).toBe("/users/1");
  });

  it("a required header left out is refused (a cast past the types)", async () => {
    const router = checked((r) => {
      r.post(
        "/users",
        returns(created, () => reply(201, user) as never),
      );
    });
    const response = await router.fetch("/users", { method: "POST" });
    expect(response.status).toBe(500);
  });

  it("a declared media type passes, and the JSON one is refused a CSV body (a cast)", async () => {
    const table = {
      200: {
        content: {
          "application/json": User,
          "text/csv": z.string(),
        },
      },
    };
    const router = checked((r) => {
      r.get(
        "/csv",
        returns(table, () => reply(200, "id\n1", { type: "text/csv" })),
      );
      r.get(
        "/wrong",
        returns(table, () => reply(200, user, { type: "text/csv" } as never)),
      );
    });
    const csv = await router.fetch("/csv");
    expect(csv.status).toBe(200);
    expect(await csv.text()).toBe("id\n1");
    const wrong = await router.fetch("/wrong");
    expect(wrong.status).toBe(500);
  });

  it("a variant's body is checked against that variant alone (negative control)", async () => {
    const router = checked((r) => {
      r.get(
        "/view",
        returns(
          {
            200: variants({
              admin: {
                content: {
                  "application/json": z.object({
                    id: z.string(),
                    secret: z.string(),
                  }),
                },
              },
              user: { content: { "application/json": User } },
            }),
          },
          () => reply(200, { id: "1" }, { variant: "admin" }) as never,
        ),
      );
    });
    expect((await router.fetch("/view")).status).toBe(500);
  });

  it("a redirect passes a table that declares its location", async () => {
    const router = checked((r) => {
      r.get(
        "/old",
        returns({ 301: { headers: z.object({ location: z.string() }) } }, () =>
          reply.redirect("/new", 301),
        ),
      );
    });
    const response = await router.fetch("/old");
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe("/new");
  });
});

describe("reply()'s options: the values", () => {
  it("are on the Reply, the header names lower-cased and frozen", () => {
    const answer = reply(201, user, {
      headers: { Location: "/u/1" },
      type: "json",
      variant: "full",
    });
    expect(answer).toBeInstanceOf(Reply);
    expect(answer.headers).toEqual({ location: "/u/1" });
    expect(Object.isFrozen(answer.headers)).toBe(true);
    expect(answer.type).toBe("json");
    expect(answer.variant).toBe("full");
    const bare = reply(200, user);
    expect([bare.headers, bare.type, bare.variant]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("a redirect is a Reply with its location", () => {
    const answer = reply.redirect("/new", 307);
    expect(answer).toBeInstanceOf(Reply);
    expect(answer.status).toBe(307);
    expect(answer.headers).toEqual({ location: "/new" });
    expect(answer.body).toBeUndefined();
  });

  it("refuses options that are not options", () => {
    expect(() => reply(200, "x", "text/csv" as never)).toThrow(
      new TypeError("reply(): the options must be an object"),
    );
    expect(() => reply(200, "x", { type: "" })).toThrow(
      new TypeError("reply(): options.type must be a non-empty string"),
    );
    expect(() => reply(200, "x", { variant: 1 as never })).toThrow(
      new TypeError("reply(): options.variant must be a non-empty string"),
    );
    expect(() => reply(200, "x", { headers: "a" as never })).toThrow(
      new TypeError(
        "reply(): options.headers must be an object of header names to strings",
      ),
    );
    expect(() =>
      reply(200, "x", { headers: { "retry-after": 30 as never } }),
    ).toThrow(
      new TypeError(
        'reply(): options.headers["retry-after"] must be a string or an array of strings',
      ),
    );
  });

  it("reply.redirect() refuses a status or a location that is not one", () => {
    expect(() => reply.redirect("/new", 200 as never)).toThrow(
      new RangeError(
        "reply.redirect(): the status must be 301, 302, 303, 307 or 308, got 200",
      ),
    );
    expect(() => reply.redirect("")).toThrow(
      new TypeError(
        "reply.redirect(): the location must be a non-empty string",
      ),
    );
  });
});
