import type { BunResponse } from "../lib/BunResponse";
import { Buffer } from "node:buffer";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";

/**
 * A response with an empty body carries the same `Content-Type` on GET as on
 * HEAD, served and through the socket-free `fetch()` (#1086), and the one
 * Express 5 sends where @bunnery/common follows Express's type.
 *
 * `EXPRESS` is what `express@5.3.0` on Node 24.22 sent for each handler, GET
 * and HEAD alike (measured 2026-12-09 over a socket). Two rows differ on
 * purpose, because @bunnery/common's `send(string)` is documented as
 * `text/plain;charset=utf-8` where Express's is `text/html`, and its
 * `end(chunk)` sends the chunk as `send(chunk)` does, where Express's sets no
 * type: `send("")` and `end("")` follow those rules, so an empty string gets
 * the type a non-empty one does.
 *
 * Bun writes no `Content-Type` for a served `new Response("")`
 * (oven-sh/bun#50326) and none for a body-less one, so these were the GET
 * rows that went without (`json(undefined)` everywhere, `send("")` when
 * served) while their HEADs had one.
 */

const TEXT = "text/plain;charset=utf-8";
const JSON_TYPE = "application/json;charset=utf-8";
const BYTES = "application/octet-stream";

/** Each handler, Express 5.3.0's type for it, and @bunnery/common's. */
const CASES: Record<
  string,
  {
    send: (res: BunResponse) => unknown;
    express: string | null;
    bunnery: string | null;
  }
> = {
  "json(undefined)": {
    send: (res) => res.json(undefined),
    express: JSON_TYPE,
    bunnery: JSON_TYPE,
  },
  "json()": {
    send: (res) => (res.json as (body?: unknown) => BunResponse)(),
    express: JSON_TYPE,
    bunnery: JSON_TYPE,
  },
  "jsonp(undefined)": {
    send: (res) => res.jsonp(undefined),
    express: JSON_TYPE,
    bunnery: JSON_TYPE,
  },
  'json("")': {
    send: (res) => res.json(""),
    express: JSON_TYPE,
    bunnery: JSON_TYPE,
  },
  'send("")': {
    send: (res) => res.send(""),
    express: "text/html;charset=utf-8",
    bunnery: TEXT,
  },
  'status(201).send("")': {
    send: (res) => res.status(201).send(""),
    express: "text/html;charset=utf-8",
    bunnery: TEXT,
  },
  'end("")': { send: (res) => res.end(""), express: null, bunnery: TEXT },
  "send(Buffer.alloc(0))": {
    send: (res) => res.send(Buffer.alloc(0)),
    express: BYTES,
    bunnery: BYTES,
  },
  "send()": {
    send: (res) => (res.send as (body?: unknown) => BunResponse)(),
    express: null,
    bunnery: null,
  },
  "send(null)": { send: (res) => res.send(null), express: null, bunnery: null },
  "end()": { send: (res) => res.end(), express: null, bunnery: null },
};

/** The rows where @bunnery/common deliberately differs from Express. */
const DIFFERS_FROM_EXPRESS = new Set([
  'send("")',
  'status(201).send("")',
  'end("")',
]);

/** `type` with the spaces after `;` removed, as Bun writes it. */
const normalise = (type: string | null) =>
  type === null ? null : type.replace(/;\s*/g, ";").toLowerCase();

/** A route path for the case `name`: its index, since a name is not a path. */
const pathOf = (name: string) => `/case-${Object.keys(CASES).indexOf(name)}`;

let app: BunHttpAdapter;
let port: number;

beforeAll(async () => {
  app = new BunHttpAdapter();
  for (const [name, { send }] of Object.entries(CASES)) {
    app.get(pathOf(name), (_req, res) => {
      void send(res);
    });
  }
  port = Number((await app.listen(0)).port);
});

afterAll(async () => {
  await app.close();
});

/** The `Content-Type` of `name`'s answer to `method`, served and through `fetch()`. */
async function typesOf(name: string, method: "GET" | "HEAD") {
  const path = pathOf(name);
  const served = await fetch(`http://127.0.0.1:${port}${path}`, { method });
  await served.arrayBuffer();
  const socketFree = await app.fetch(path, { method });
  return {
    served: served.headers.get("content-type"),
    fetch: socketFree.headers.get("content-type"),
  };
}

describe("an empty body's Content-Type (#1086)", () => {
  for (const [name, { express, bunnery }] of Object.entries(CASES)) {
    it(`${name}: GET and HEAD, served and through fetch(), carry ${bunnery ?? "none"}`, async () => {
      const get = await typesOf(name, "GET");
      const head = await typesOf(name, "HEAD");
      expect({ get, head }).toEqual({
        get: { served: bunnery, fetch: bunnery },
        head: { served: bunnery, fetch: bunnery },
      });
      // Express's, unless the row is one of the documented differences.
      expect(normalise(bunnery) === normalise(express)).toBe(
        !DIFFERS_FROM_EXPRESS.has(name),
      );
    });
  }

  it("the bodies stay empty", async () => {
    for (const name of ["json(undefined)", 'send("")']) {
      const path = pathOf(name);
      const served = await fetch(`http://127.0.0.1:${port}${path}`);
      expect(await served.text()).toBe("");
      expect(served.headers.get("content-length")).toBe("0");
      expect(await (await app.fetch(path)).text()).toBe("");
    }
  });
});
