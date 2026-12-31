/**
 * Differential tests: `res.set()` and `res.header()` against Express 5's
 * (`express` 5.3.0, a devDependency kept for these comparisons). Each case
 * runs the same handler on an Express app and on `BunHttpAdapter`, and the
 * status and the headers the handler set are compared.
 */
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import express from "express";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";

/** What a case's handler is given: the one call shape both responses share. */
interface Settable {
  set: (...args: never[]) => unknown;
  send: (body: string) => unknown;
}

/** A case: a name, and what its handler does before sending `"ok"`. */
interface Case {
  readonly name: string;
  readonly run: (res: Settable) => void;
  /**
   * Whether the case sets `Content-Type`. One it does not set is `send()`'s
   * own, which differs on purpose (`text/plain` here, `text/html` on
   * Express), so it is not compared.
   */
  readonly typed?: true;
}

/** Fields with an inherited enumerable key, which Express's `for…in` reads. */
class Inheriting {
  /** The object's own field. */
  "X-Own" = "mine";
}
Object.defineProperty(Inheriting.prototype, "X-Inherited", {
  value: "yes",
  enumerable: true,
});
const inherited = new Inheriting();

const CASES: readonly Case[] = [
  {
    name: "the object form: a Content-Type completed, an array, a number",
    typed: true,
    run: (res) =>
      Reflect.apply(res.set, res, [
        { "Content-Type": "text/html", "X-Many": ["a", "b"], "X-Count": 5 },
      ]),
  },
  {
    name: "the object form: a Content-Type named by its extension",
    typed: true,
    run: (res) => Reflect.apply(res.set, res, [{ "content-type": "csv" }]),
  },
  {
    name: "the object form: inherited keys too",
    run: (res) => Reflect.apply(res.set, res, [inherited]),
  },
  {
    name: "two arguments: a number converted with String()",
    run: (res) => Reflect.apply(res.set, res, ["X-Count", 7]),
  },
  {
    name: "two arguments: an array of numbers",
    run: (res) => Reflect.apply(res.set, res, ["X-Many", [1, 2]]),
  },
  {
    name: "a Content-Type array: a TypeError, so a 500",
    run: (res) => Reflect.apply(res.set, res, ["Content-Type", ["a/b"]]),
  },
  {
    name: "res.header(): the same object form",
    typed: true,
    run: (res) =>
      Reflect.apply(Reflect.get(res, "header"), res, [
        { "Content-Type": "json", "X-A": "1" },
      ]),
  },
];

/** The headers compared: every `x-` header but Express's own, and the type when `typed`. */
function compared(response: Response, typed: boolean): [string, string][] {
  return [...response.headers]
    .filter(
      ([name]) =>
        ((typed && name === "content-type") || name.startsWith("x-")) &&
        name !== "x-powered-by",
    )
    .map(([name, value]) => [name, value.replace(/;\s*charset/, "; charset")]);
}

let server: Server;
let expressUrl = "";
const adapter = new BunHttpAdapter(0);

beforeAll(async () => {
  const app = express();
  CASES.forEach((entry, index) => {
    app.get(`/${index}`, (_req, res) => {
      entry.run(res);
      res.send("ok");
    });
    adapter.get(`/${index}`, (_req, res) => {
      entry.run(res);
      res.send("ok");
    });
  });
  server = app.listen(0);
  await new Promise<void>((resolve) => {
    server.once("listening", () => resolve());
  });
  const address = server.address();
  expressUrl =
    typeof address === "object" && address !== null
      ? `http://127.0.0.1:${address.port}`
      : "";
});

afterAll(async () => {
  server.close();
  await adapter.close();
});

describe("res.set() and res.header() against Express 5", () => {
  CASES.forEach((entry, index) => {
    it(entry.name, async () => {
      const theirs = await fetch(`${expressUrl}/${index}`);
      const ours = await adapter.fetch(`/${index}`);
      expect(ours.status).toBe(theirs.status);
      if (theirs.status === 200) {
        const typed = entry.typed === true;
        expect(compared(ours, typed)).toEqual(compared(theirs, typed));
        expect(await ours.text()).toBe(await theirs.text());
      }
    });
  });
});
