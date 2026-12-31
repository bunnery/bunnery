/**
 * The answer to an error keeps the headers the request's response had set
 * before it, as Express 5 answers on that same response: an error handler
 * (`setErrorHandler`) gets it, and with none the final page is written over
 * it, less the `Content-Encoding`, `Content-Language` and `Content-Range`
 * finalhandler removes and with the page's own `Content-Type`,
 * `Content-Security-Policy` and `X-Content-Type-Options`.
 *
 * Each case runs on Express 5 (a devDependency, served on port 0) and on
 * `BunHttpAdapter` (`fetch()`), and their answers are compared.
 */
import type {
  NextFunction,
  Request,
  Response as ExpressResponse,
} from "express";
import type { BunRequest } from "../lib/BunRequest";
import type { BunResponse } from "../lib/BunResponse";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import express from "express";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";

/** The headers compared, lower-case. */
const COMPARED = [
  "vary",
  "x-set-before",
  "set-cookie",
  "access-control-allow-origin",
  "content-encoding",
  "content-language",
  "content-range",
  "content-type",
  "content-security-policy",
  "x-content-type-options",
] as const;

/** What a case's answer is compared on. */
interface Seen {
  /** The status. */
  status: number;
  /** Each compared header, `null` when absent. */
  headers: Record<string, string | null>;
}

/** What one case does: the same steps on either framework's response. */
interface Case {
  /** Its name. */
  name: string;
  /** The request's `Accept`, when it sends one. */
  accept?: string;
  /** Sets headers on the response before the error. */
  before: (set: (name: string, value: string | string[]) => void) => void;
  /** Whether an error handler answers (with JSON), or the final page does. */
  handled: boolean;
  /** `format`: the error is `res.format()`'s 406; else a thrown 418. */
  error?: "format";
}

const CASES: Case[] = [
  {
    name: "a header set before a thrown error",
    before: (set) => set("x-set-before", "1"),
    handled: false,
  },
  {
    name: "a header set before a thrown error, with an error handler",
    before: (set) => set("x-set-before", "1"),
    handled: true,
  },
  {
    name: "res.format()'s 406 keeps its Vary",
    accept: "image/png",
    before: () => {},
    handled: false,
    error: "format",
  },
  {
    name: "res.format()'s 406 keeps its Vary, with an error handler",
    accept: "image/png",
    before: () => {},
    handled: true,
    error: "format",
  },
  {
    name: "CORS and a cookie set before the error",
    before: (set) => {
      set("access-control-allow-origin", "https://app.example.com");
      set("set-cookie", ["a=1; Path=/", "b=2; Path=/"]);
    },
    handled: false,
  },
  {
    name: "the content headers finalhandler removes, and a content type",
    before: (set) => {
      set("content-encoding", "br");
      set("content-language", "fr");
      set("content-range", "bytes 0-1/2");
      set("content-type", "text/csv");
    },
    handled: false,
  },
  {
    name: "the page's own policy over a policy set before",
    before: (set) => {
      set("content-security-policy", "default-src 'self'");
      set("x-content-type-options", "nosniff");
    },
    handled: false,
  },
];

/** The status an error carries, else 500. */
function statusOf(error: unknown): number {
  return typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number"
    ? error.status
    : 500;
}

/** The error a case raises. */
function failure(): Error {
  return Object.assign(new Error("boom"), { status: 418 });
}

/** A case's answer, as compared. */
async function seen(response: Response): Promise<Seen> {
  await response.arrayBuffer();
  const headers: Seen["headers"] = {};
  for (const name of COMPARED) {
    const value =
      name === "set-cookie"
        ? response.headers.getSetCookie().join(", ") || null
        : response.headers.get(name);
    // `res.json()` writes `application/json;charset=utf-8` where Express
    // writes `; charset=`: the same type, compared without the space.
    headers[name] =
      name === "content-type" && value !== null
        ? value.replace("; ", ";")
        : value;
  }
  return { status: response.status, headers };
}

let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  CASES.forEach((c, index) => {
    app.get(`/${index}`, (_req: Request, res: ExpressResponse) => {
      c.before((name, value) => res.setHeader(name, value));
      if (c.error === "format") {
        res.format({ json: () => res.json({ ok: true }) });
        return;
      }
      throw failure();
    });
  });
  app.use(
    (
      error: unknown,
      req: Request,
      res: ExpressResponse,
      next: NextFunction,
    ) => {
      const index = Number(req.path.slice(1));
      if (!CASES[index]!.handled) {
        next(error);
        return;
      }
      res.status(statusOf(error)).json({ error: "handled" });
    },
  );
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error(`Express is not listening on a port: ${address}`);
  }
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(() => {
  server.close();
});

/** The adapter for one case. */
function bunnery(c: Case): BunHttpAdapter {
  const app = new BunHttpAdapter();
  app.get("/", (_req: BunRequest, res: BunResponse) => {
    c.before((name, value) => res.setHeader(name, value));
    if (c.error === "format") {
      res.format({ json: (_q, r) => r.json({ ok: true }) });
      return;
    }
    throw failure();
  });
  if (c.handled) {
    app.setErrorHandler((error: unknown, _req, res) => {
      res.status(statusOf(error)).json({ error: "handled" });
    });
  }
  return app;
}

describe("an error's answer keeps the headers set before it, as Express 5's", () => {
  CASES.forEach((c, index) => {
    it(c.name, async () => {
      const init =
        c.accept === undefined ? {} : { headers: { accept: c.accept } };
      const expected = await seen(await fetch(`${base}/${index}`, init));
      const actual = await seen(await bunnery(c).fetch("/", init));
      expect(actual).toEqual(expected);
    });
  });
});
