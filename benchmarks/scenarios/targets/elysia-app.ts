/**
 * The shared route set on Elysia, for `elysia.ts` (1.4, the npm `latest`) and
 * `elysia2.ts` (2.0, the `elysia2` alias in ../../package.json). The
 * validated route declares its rules in Elysia's own `t`, the schema Elysia
 * compiles into its handler.
 */
import type * as Elysia1 from "elysia";
import { bump, HEADERS, ROUTES, validatedReply } from "../shared";

/**
 * Builds the app on the Elysia module given and listens on port 0.
 * `hookFirst`: the module takes a route's hook before its handler (Elysia 2).
 */
export function startElysia(mod: typeof Elysia1, hookFirst = false): number {
  const { Elysia, t } = mod;
  let app = new Elysia()
    .get("/static", () => "ok")
    .get("/user/:id", ({ params }) => params.id)
    .get("/assets/*", () => "ok")
    .guard(
      {
        beforeHandle: [
          (ctx) => void bump(ctx as { hits?: number }),
          (ctx) => void bump(ctx as { hits?: number }),
          (ctx) => void bump(ctx as { hits?: number }),
        ],
      },
      (g) => g.get("/mw/hit", (ctx) => `mw:${(ctx as { hits?: number }).hits}`),
    )
    .get("/async", async () => {
      await null;
      return "ok";
    })
    .get("/headers", ({ set }) => {
      Object.assign(set.headers, HEADERS);
      return "ok";
    })
    .post("/json", ({ body }) => ({
      ok: true,
      n: (body as { n: number }).n,
    }))
    .post("/form", ({ body }) => body)
    .post("/upload", ({ body }) => {
      const form = body as { field: string; file: File };
      return { field: form.field, size: form.file.size };
    })
    .post("/binary", ({ body }) => ({
      size: (body as ArrayBuffer).byteLength,
    }))
    .post("/text", ({ body }) => ({ length: (body as string).length }));
  const hook = {
    body: t.Object({
      name: t.String({ minLength: 1, maxLength: 64 }),
      age: t.Integer({ minimum: 0, maximum: 150 }),
    }),
    query: t.Object({
      limit: t.Integer({ minimum: 1, maximum: 100 }),
    }),
  };
  const handler = (ctx: {
    params: { id: string };
    query: { limit: number };
    body: { name: string; age: number };
  }) => validatedReply(ctx.params.id, ctx.query, ctx.body);
  // Elysia 1 takes (path, handler, hook); Elysia 2 refuses that order and
  // takes (path, hook, handler).
  const loose = app as unknown as {
    post: (path: string, a: unknown, b: unknown) => typeof app;
  };
  app = hookFirst
    ? loose.post("/validated/:id", hook, handler)
    : loose.post("/validated/:id", handler, hook);
  for (let i = 0; i < ROUTES; i++) {
    app = app.get(
      `/r${i}/:id`,
      ({ params }) => `r${i}:${params.id}`,
    ) as unknown as typeof app;
  }
  app.listen(0);
  return app.server!.port!;
}
