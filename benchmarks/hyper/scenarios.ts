/**
 * The shared route set as a Hyper application, for `../wrk.ts` and
 * `../coldstart.ts`. Written as Hyper's docs write an app: `new Hyper()` with
 * verb shortcuts, handlers that return a string (text) or a plain object
 * (JSON), the body Hyper parses for the route (`body`), the three `/mw`
 * middleware on a sub-app mounted at `/mw`, and the validated route's body and
 * query checked by the route's own Standard Schema options, with zod.
 * Hyper's defaults are kept (its secure-by-default headers and checks, its
 * 10 s idle timeout, its 1 MiB body limit): nothing is tuned for the
 * benchmark.
 *
 * Served from this directory (see `tsconfig.json`): the app imports the
 * vendored framework (`src/hyper/`) through the `@hyper/*` alias there.
 */
import type { Middleware } from "@hyper/core";
import { Hyper, text } from "@hyper/core";
import {
  bump,
  HEADERS,
  ROUTES,
  serve,
  ValidatedBody,
  ValidatedQuery,
  validatedReply,
} from "../scenarios/shared";

/** What the `/mw` middleware count on the request's context. */
interface Hits {
  hits?: number;
}

/** One `/mw` middleware: counts itself on the request's context. */
const count: Middleware = ({ ctx, next }) => {
  bump(ctx);
  return next();
};

export function start(): number {
  const mw = new Hyper({ prefix: "/mw" })
    .use(count)
    .use(count)
    .use(count)
    .get("/hit", ({ ctx }) => `mw:${(ctx as Hits).hits}`);

  const app = new Hyper()
    .get("/static", () => "ok")
    .get("/user/:id", ({ params }) => params.id)
    .get("/assets/*", () => "ok")
    .use(mw)
    .get("/async", async () => {
      await null;
      return "ok";
    })
    .get("/headers", () => text("ok", { headers: HEADERS }))
    .post("/json", ({ body }) => ({ ok: true, n: (body as { n: number }).n }))
    .post("/form", ({ body }) => body as Record<string, string>)
    .post("/upload", ({ body }) => {
      const form = body as FormData;
      return {
        field: form.get("field"),
        size: (form.get("file") as File).size,
      };
    })
    .post("/binary", ({ body }) => ({
      size: (body as ArrayBuffer).byteLength,
    }))
    .post("/text", ({ body }) => ({ length: (body as string).length }))
    .post(
      "/validated/:id",
      { body: ValidatedBody, query: ValidatedQuery },
      ({ params, query, body }) => validatedReply(params.id, query, body),
    );
  for (let i = 0; i < ROUTES; i++) {
    app.get(`/r${i}/:id`, ({ params }) => `r${i}:${params.id}`);
  }
  app.listen({ port: 0 });
  return app.server!.port!;
}

if (import.meta.main) {
  await serve(start);
}
