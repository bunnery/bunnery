import type { BunResponse } from "../lib/BunResponse";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";

/**
 * `res.sendStatus(code)` answers as Express 5's does (#1096): the reason
 * phrase as `text/plain; charset=utf-8`, spelled as Express spells it, on GET
 * and HEAD, served and through the socket-free `fetch()`; a type set earlier
 * is replaced; a `204` has neither type nor body.
 *
 * `EXPRESS` is what `express@5.3.0` on Node 24.22 sent for each handler, GET
 * and HEAD alike (measured 2026-12-09 over a socket): status, `Content-Type`
 * and the GET body.
 */

const PLAIN = "text/plain; charset=utf-8";

/** Each handler and Express 5.3.0's answer to it. */
const CASES: Record<
  string,
  {
    send: (res: BunResponse) => unknown;
    express: { status: number; type: string | null; body: string };
  }
> = {
  "sendStatus(200)": {
    send: (res) => res.sendStatus(200),
    express: { status: 200, type: PLAIN, body: "OK" },
  },
  "sendStatus(201)": {
    send: (res) => res.sendStatus(201),
    express: { status: 201, type: PLAIN, body: "Created" },
  },
  "sendStatus(404)": {
    send: (res) => res.sendStatus(404),
    express: { status: 404, type: PLAIN, body: "Not Found" },
  },
  "sendStatus(599), no reason phrase": {
    send: (res) => res.sendStatus(599),
    express: { status: 599, type: PLAIN, body: "599" },
  },
  'type("html"), then sendStatus(500)': {
    send: (res) => {
      res.type("html");
      return res.sendStatus(500);
    },
    express: { status: 500, type: PLAIN, body: "Internal Server Error" },
  },
  'set("X-A"), then sendStatus(403)': {
    send: (res) => {
      res.set("X-A", "1");
      return res.sendStatus(403);
    },
    express: { status: 403, type: PLAIN, body: "Forbidden" },
  },
  "sendStatus(204)": {
    send: (res) => res.sendStatus(204),
    express: { status: 204, type: null, body: "" },
  },
};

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

/** Status, type and body of `name`'s answer to `method`, served and through `fetch()`. */
async function answersOf(name: string, method: "GET" | "HEAD") {
  const read = async (response: Response) => ({
    status: response.status,
    type: response.headers.get("content-type"),
    body: await response.text(),
  });
  return {
    served: await read(
      await fetch(`http://127.0.0.1:${port}${pathOf(name)}`, { method }),
    ),
    fetch: await read(await app.fetch(pathOf(name), { method })),
  };
}

describe("res.sendStatus() answers as Express 5 (#1096)", () => {
  for (const [name, { express }] of Object.entries(CASES)) {
    it(`${name}: ${express.status} ${express.type ?? "with no type"}`, async () => {
      const head = { ...express, body: "" };
      expect({
        get: await answersOf(name, "GET"),
        head: await answersOf(name, "HEAD"),
      }).toEqual({
        get: { served: express, fetch: express },
        head: { served: head, fetch: head },
      });
    });
  }
});
