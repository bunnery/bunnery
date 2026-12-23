/**
 * What every scenario server shares: the route count, the `/headers` set, the
 * middleware's work, the Express-style route set and the validated route's
 * schemas. Kept apart from `servers.ts` so a target's entry
 * (`targets/<target>.ts`) imports nothing of the other targets: under
 * `bun --aot` and `bun build --compile --aot` each target is checked and
 * compiled as its own program.
 */
import process from "node:process";
import { z } from "zod";

/** How many `/r<i>/:id` routes each target registers (`ROUTES`, 1000). */
export const ROUTES = Number(process.env.ROUTES ?? 1000);

/** The three headers `GET /headers` sets, on every target. */
export const HEADERS = {
  "content-type": "text/plain; charset=utf-8",
  "access-control-allow-origin": "*",
  vary: "Origin",
} as const;

/** One `/mw` middleware's work: count itself on the request. */
export function bump(req: { hits?: number }): void {
  req.hits = (req.hits ?? 0) + 1;
}

/**
 * `POST /validated/:id?limit=<n>`'s JSON body, as zod (@bunnery/common,
 * @bunnery/nest, Hono, Bun.serve). Elysia declares the same rules in its own
 * `t` (`targets/elysia-app.ts`).
 */
export const ValidatedBody = z.object({
  name: z.string().min(1).max(64),
  age: z.number().int().min(0).max(150),
});

/** `POST /validated/:id`'s query: `limit`, coerced to an integer 1-100. */
export const ValidatedQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100),
});

/** What `POST /validated/:id` answers with, built from the parsed parts. */
export function validatedReply(
  id: string,
  query: { limit: number },
  body: { name: string; age: number },
): { id: string; limit: number; name: string; age: number } {
  return { id, limit: query.limit, name: body.name, age: body.age };
}

/** The request an Express-style handler sees. */
export interface Req {
  /** The one param the shared routes read (`/user/:id`, `/r<i>/:id`). */
  params: { id: string };
  body: { n: number };
  hits?: number;
}
/** The response an Express-style handler sees. */
export interface Res {
  send: (body: string) => unknown;
  json: (body: unknown) => unknown;
  set: (name: string, value: string) => Res;
}
/** An Express-style `next`. */
export type Next = () => void;
/** The Express-style API @bunnery/common and Express share. */
export interface ExpressStyle {
  get: (
    path: string,
    ...handlers: ((req: Req, res: Res, next: Next) => unknown)[]
  ) => unknown;
  post: (
    path: string,
    ...handlers: ((req: Req, res: Res, next: Next) => unknown)[]
  ) => unknown;
  use: (
    path: string,
    ...handlers: ((req: Req, res: Res, next: Next) => unknown)[]
  ) => unknown;
}

/**
 * The shared route set on an Express-style API (@bunnery/common, Express).
 * `wildcard` is the catch-all's spelling: Express 5 requires a named one.
 */
export function registerExpressStyle(
  app: ExpressStyle,
  wildcard = "/assets/*",
): void {
  const mw = (req: Req, _res: Res, next: Next) => {
    bump(req);
    next();
  };
  app.use("/mw", mw);
  app.use("/mw", mw);
  app.use("/mw", mw);
  app.get("/static", (_req, res) => res.send("ok"));
  app.get("/user/:id", (req, res) => res.send(req.params.id));
  app.get(wildcard, (_req, res) => res.send("ok"));
  app.get("/mw/hit", (req, res) => res.send(`mw:${req.hits}`));
  app.post("/json", (req, res) => res.json({ ok: true, n: req.body.n }));
  app.get("/async", async (_req, res) => {
    await null;
    res.send("ok");
  });
  app.get("/headers", (_req, res) => {
    res.set("content-type", HEADERS["content-type"]);
    res.set(
      "access-control-allow-origin",
      HEADERS["access-control-allow-origin"],
    );
    res.set("vary", HEADERS.vary);
    res.send("ok");
  });
  for (let i = 0; i < ROUTES; i++) {
    app.get(`/r${i}/:id`, (req, res) => res.send(`r${i}:${req.params.id}`));
  }
}

/** Starts a target and prints `READY <port>`, for `../wrk.ts`. */
export async function serve(
  start: () => number | Promise<number>,
): Promise<void> {
  // Exit normally on SIGTERM, so an executable built with
  // `--aot-record-order` writes its order file (it does so on exit).
  process.on("SIGTERM", () => process.exit(0));
  console.log(`READY ${await start()}`);
}
