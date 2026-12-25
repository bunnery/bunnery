import type { BunResponse, BunResponseTransform } from "../lib";
import { afterEach, describe, expect, it } from "bun:test";
import {
  applyErrorTransforms,
  BunHttpAdapter,
  BunResponse as BunResponseClass,
} from "../lib";
import { makeRequest } from "./helpers";

/**
 * `res.addResponseTransform(t, { errors: true })`: a transform that also runs
 * on what the adapter's error handling answers, built on a response of its
 * own (`setErrorHandler`, the final error page).
 */

/** A transform that wraps a body's text and counts its runs in a header. */
const wrapping = (): BunResponseTransform => ({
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
});

const adapters: BunHttpAdapter[] = [];
afterEach(async () => {
  await Promise.all(adapters.splice(0).map((adapter) => adapter.close()));
});

/** An adapter whose middleware registers the wrapping transform, and whose route throws. */
function throwing(errors: boolean): BunHttpAdapter {
  const adapter = new BunHttpAdapter();
  adapters.push(adapter);
  adapter.use((_req, res: BunResponse, next) => {
    res.addResponseTransform(wrapping(), { first: true, errors });
    next();
  });
  adapter.get("/boom", () => {
    throw new Error("the secret");
  });
  return adapter;
}

/** What `adapter` answers `/boom` with. */
async function boom(adapter: BunHttpAdapter, path = "/boom") {
  const response = await adapter.fetch(path);
  return {
    status: response.status,
    runs: response.headers.get("x-wrapped"),
    text: await response.text(),
  };
}

describe("addResponseTransform({ errors: true })", () => {
  it("runs on the final error page, once", async () => {
    const page = await boom(throwing(true));
    expect(page.status).toBe(500);
    expect(page.runs).toBe("1");
    expect(page.text).toMatch(/^<[\s\S]*Internal Server Error[\s\S]*>$/);
  });

  it("does not without it (control)", async () => {
    const page = await boom(throwing(false));
    expect(page.status).toBe(500);
    expect(page.runs).toBeNull();
  });

  it("runs on a setErrorHandler() handler's answer", async () => {
    const adapter = throwing(true);
    adapter.setErrorHandler((error, _req, res, _next) => {
      res.status(503).send((error as Error).message);
    });
    expect(await boom(adapter)).toEqual({
      status: 503,
      runs: "1",
      text: "<the secret>",
    });
  });

  it("runs on it when the handler's own response has transforms", async () => {
    const adapter = throwing(true);
    adapter.setErrorHandler((error, _req, res, _next) => {
      res.addResponseTransform({ transform: (response) => response });
      res.send((error as Error).message);
    });
    expect(await boom(adapter)).toMatchObject({
      runs: "1",
      text: "<the secret>",
    });
  });

  it("runs once on what a route answers", async () => {
    const adapter = throwing(true);
    adapter.get("/ok", (_req, res) => {
      res.send("fine");
    });
    expect(await boom(adapter, "/ok")).toEqual({
      status: 200,
      runs: "1",
      text: "<fine>",
    });
  });

  it("answers the bare error page when the transform throws", async () => {
    const adapter = new BunHttpAdapter();
    adapters.push(adapter);
    adapter.use((_req, res: BunResponse, next) => {
      res.addResponseTransform(
        {
          transform: () => {
            throw new Error("cannot transform");
          },
        },
        { errors: true },
      );
      next();
    });
    adapter.get("/boom", (_req, res) => {
      res.send("the secret");
    });
    adapter.setErrorHandler((_error, _req, res, _next) => {
      res.send("the secret");
    });
    const page = await boom(adapter);
    expect(page.status).toBe(500);
    expect(page.text).toContain("Internal Server Error");
    expect(page.text).not.toContain("the secret");
  });

  it("works for a served request as for a socket-free one", async () => {
    const adapter = throwing(true);
    adapter.setErrorHandler((error, _req, res, _next) => {
      res.status(503).send((error as Error).message);
    });
    await adapter.listen(0);
    const url = await adapter.getListenAddress();
    const response = await fetch(new URL("/boom", url));
    expect(response.headers.get("x-wrapped")).toBe("1");
    expect(await response.text()).toBe("<the secret>");
  });
});

describe("applyErrorTransforms()", () => {
  it("answers the same Response when none is registered", async () => {
    const response = new Response("x");
    expect(applyErrorTransforms(await makeRequest(), response)).toBe(response);
  });

  it("runs them in the order addResponseTransform() gives them", async () => {
    const req = await makeRequest();
    const order: string[] = [];
    const named = (name: string): BunResponseTransform => ({
      transform: (response) => {
        order.push(name);
        return response;
      },
    });
    new BunResponseClass(req)
      .addResponseTransform(named("b"), { errors: true })
      .addResponseTransform(named("c"), { errors: true })
      .addResponseTransform(named("a"), { errors: true, first: true });
    applyErrorTransforms(req, new Response("x"));
    expect(order).toEqual(["a", "b", "c"]);
  });
});

describe("addResponseTransform({ errors: true })'s context.body", () => {
  /** An adapter whose route throws a 400, with a transform that records the body each run is given. */
  function seeing(handler?: "json" | "next"): {
    adapter: BunHttpAdapter;
    seen: unknown[];
  } {
    const adapter = new BunHttpAdapter();
    adapters.push(adapter);
    const seen: unknown[] = [];
    adapter.use((_req, res: BunResponse, next) => {
      res.addResponseTransform(
        {
          transform: (response, context) => {
            seen.push(
              typeof context.body === "string"
                ? context.body
                : context.body === undefined
                  ? undefined
                  : "not text",
            );
            return response;
          },
        },
        { errors: true },
      );
      next();
    });
    adapter.post("/bad", () => {
      throw Object.assign(new Error("bad"), { status: 400 });
    });
    if (handler === "json") {
      adapter.setErrorHandler((_error, _req, res) => {
        res.status(400).json({ problem: "bad" });
      });
    } else if (handler === "next") {
      adapter.setErrorHandler((error, _req, _res, next) =>
        next(error as Error),
      );
    }
    return { adapter, seen };
  }

  it("is the final error page's text", async () => {
    const { adapter, seen } = seeing();
    const response = await adapter.fetch("/bad", { method: "POST" });
    expect(response.status).toBe(400);
    const text = await response.text();
    expect(seen).toEqual([text]);
  });

  it("is the page's text when every error handler passes the error on", async () => {
    const { adapter, seen } = seeing("next");
    const text = await (await adapter.fetch("/bad", { method: "POST" })).text();
    expect(seen).toEqual([text]);
  });

  it("is a setErrorHandler() handler's JSON", async () => {
    const { adapter, seen } = seeing("json");
    const response = await adapter.fetch("/bad", { method: "POST" });
    expect(await response.json()).toEqual({ problem: "bad" });
    expect(seen).toEqual(['{"problem":"bad"}']);
  });

  it("is undefined for a HEAD request's page, which has no body", async () => {
    const { adapter, seen } = seeing();
    adapter.head("/bad", () => {
      throw Object.assign(new Error("bad"), { status: 400 });
    });
    expect((await adapter.fetch("/bad", { method: "HEAD" })).status).toBe(400);
    expect(seen).toEqual([undefined]);
  });

  it("is undefined after an earlier transform replaced the answer", async () => {
    const adapter = new BunHttpAdapter();
    adapters.push(adapter);
    const seen: unknown[] = [];
    adapter.use((_req, res: BunResponse, next) => {
      res.addResponseTransform(wrapping(), { errors: true });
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
      throw new Error("boom");
    });
    await (await adapter.fetch("/boom")).text();
    expect(seen).toEqual([undefined]);
  });
});
