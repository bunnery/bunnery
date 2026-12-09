import type { BunResponse } from "../lib/BunResponse";
import { Buffer } from "node:buffer";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";

/**
 * The `Content-Type` of a body sent after a type was set, as Express 5's
 * (#1097): `res.send(string)` gives the type set earlier `charset=utf-8`
 * (replacing another), `res.type()`, `res.set()`/`res.header()`,
 * `res.attachment()` and `res.format()` add a type's default charset when it
 * names none, and `res.setHeader()` writes the value as given, as Node's
 * does. Checked on GET and HEAD, served and through the socket-free
 * `fetch()`.
 *
 * `EXPRESS` is what `express@5.3.0` on Node 24.22.1 sent for each handler
 * (measured 2026-12-09 over a socket): status, `Content-Type` and the GET
 * body.
 */

const UTF8 = "; charset=utf-8";

/** Each handler, the `Accept` it is asked with, and Express 5.3.0's answer to it. */
const CASES: Record<
  string,
  {
    send: (res: BunResponse) => unknown;
    accept?: string;
    express: { status: number; type: string | null; body: string };
  }
> = {
  'type("txt"), send(string)': {
    send: (res) => res.type("txt").send("x"),
    express: { status: 200, type: `text/plain${UTF8}`, body: "x" },
  },
  'type("html"), send(string)': {
    send: (res) => res.type("html").send("<p>x</p>"),
    express: { status: 200, type: `text/html${UTF8}`, body: "<p>x</p>" },
  },
  'type("application/xml"), send(string)': {
    send: (res) => res.type("application/xml").send("<a/>"),
    express: { status: 200, type: `application/xml${UTF8}`, body: "<a/>" },
  },
  'set("Content-Type", "text/csv"), send(string)': {
    send: (res) => res.set("Content-Type", "text/csv").send("a,b"),
    express: { status: 200, type: `text/csv${UTF8}`, body: "a,b" },
  },
  'type("txt"), send(Buffer)': {
    send: (res) => res.type("txt").send(Buffer.from("x")),
    express: { status: 200, type: `text/plain${UTF8}`, body: "x" },
  },
  'set("Content-Type", "text/plain; charset=latin1"), send(string)': {
    send: (res) =>
      res.set("Content-Type", "text/plain; charset=latin1").send("x"),
    express: { status: 200, type: `text/plain${UTF8}`, body: "x" },
  },
  'set("Content-Type", "text/plain; charset=latin1"), send(Buffer)': {
    send: (res) =>
      res
        .set("Content-Type", "text/plain; charset=latin1")
        .send(Buffer.from("x")),
    express: { status: 200, type: "text/plain; charset=latin1", body: "x" },
  },
  'setHeader("Content-Type", "text/csv"), send(Buffer)': {
    send: (res) => {
      res.setHeader("Content-Type", "text/csv");
      return res.send(Buffer.from("a,b"));
    },
    express: { status: 200, type: "text/csv", body: "a,b" },
  },
  'setHeader("Content-Type", "application/xml"), send(string)': {
    send: (res) => {
      res.setHeader("Content-Type", "application/xml");
      return res.send("<a/>");
    },
    express: { status: 200, type: `application/xml${UTF8}`, body: "<a/>" },
  },
  'type("application/octet-stream"), send(Buffer)': {
    send: (res) => res.type("application/octet-stream").send(Buffer.from("x")),
    express: { status: 200, type: "application/octet-stream", body: "x" },
  },
  'set("Content-Type", "html"), send(Buffer)': {
    send: (res) => res.set("Content-Type", "html").send(Buffer.from("x")),
    express: { status: 200, type: `text/html${UTF8}`, body: "x" },
  },
  'header("Content-Type", "text/csv"), send(Buffer)': {
    send: (res) =>
      res.header("Content-Type", "text/csv").send(Buffer.from("x")),
    express: { status: 200, type: `text/csv${UTF8}`, body: "x" },
  },
  'type("application/news-checkgroups"), send(Buffer)': {
    send: (res) =>
      res.type("application/news-checkgroups").send(Buffer.from("x")),
    express: {
      status: 200,
      type: "application/news-checkgroups; charset=us-ascii",
      body: "x",
    },
  },
  'type("application/json"), send(Buffer)': {
    send: (res) => res.type("application/json").send(Buffer.from("{}")),
    express: { status: 200, type: `application/json${UTF8}`, body: "{}" },
  },
  'type("TEXT/CSV"), send(Buffer)': {
    send: (res) => res.type("TEXT/CSV").send(Buffer.from("x")),
    express: { status: 200, type: `TEXT/CSV${UTF8}`, body: "x" },
  },
  'setHeader("Content-Type", "application/problem+json"), send(string)': {
    send: (res) => {
      res.setHeader("Content-Type", "application/problem+json");
      return res.send('{"status":404}');
    },
    express: {
      status: 200,
      type: `application/problem+json${UTF8}`,
      body: '{"status":404}',
    },
  },
  'type("txt"), status(201), send(string)': {
    send: (res) => res.type("txt").status(201).send("42"),
    express: { status: 201, type: `text/plain${UTF8}`, body: "42" },
  },
  'attachment("a.csv"), send(Buffer)': {
    send: (res) => res.attachment("a.csv").send(Buffer.from("a,b")),
    express: { status: 200, type: `text/csv${UTF8}`, body: "a,b" },
  },
  "format text/csv, send(Buffer)": {
    send: (res) =>
      res.format({ "text/csv": () => res.send(Buffer.from("a,b")) }),
    accept: "text/csv",
    express: { status: 200, type: `text/csv${UTF8}`, body: "a,b" },
  },
  "format text, send(Buffer)": {
    send: (res) => res.format({ text: () => res.send(Buffer.from("x")) }),
    accept: "text/plain",
    express: { status: 200, type: `text/plain${UTF8}`, body: "x" },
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
  const accept = CASES[name]?.accept;
  const headers: Record<string, string> = {};
  if (accept !== undefined) headers.accept = accept;
  const init = { method, headers };
  const read = async (response: Response) => ({
    status: response.status,
    type: response.headers.get("content-type"),
    body: await response.text(),
  });
  return {
    served: await read(
      await fetch(`http://127.0.0.1:${port}${pathOf(name)}`, init),
    ),
    fetch: await read(await app.fetch(pathOf(name), init)),
  };
}

describe("a type set before a body answers as in Express 5 (#1097)", () => {
  for (const [name, { express }] of Object.entries(CASES)) {
    it(`${name}: ${express.type}`, async () => {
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
