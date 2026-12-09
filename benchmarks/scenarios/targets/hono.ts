/**
 * Hono on `Bun.serve`, its validated route through `@hono/zod-validator`
 * (Hono's own validator, with zod).
 */
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import {
  HEADERS,
  ROUTES,
  serve,
  ValidatedBody,
  ValidatedQuery,
  validatedReply,
} from "../shared";

interface Env {
  Variables: { hits: number };
}

export function start(): number {
  const app = new Hono<Env>();
  for (let i = 0; i < 3; i++) {
    app.use("/mw/*", async (c, next) => {
      c.set("hits", (c.get("hits") ?? 0) + 1);
      await next();
    });
  }
  app.get("/static", (c) => c.text("ok"));
  app.get("/user/:id", (c) => c.text(c.req.param("id")));
  app.get("/assets/*", (c) => c.text("ok"));
  app.get("/mw/hit", (c) => c.text(`mw:${c.get("hits")}`));
  app.post("/json", async (c) => {
    const body = await c.req.json<{ n: number }>();
    return c.json({ ok: true, n: body.n });
  });
  app.post("/form", async (c) => c.json(await c.req.parseBody()));
  app.post("/upload", async (c) => {
    const body = await c.req.parseBody();
    return c.json({ field: body.field, size: (body.file as File).size });
  });
  app.post("/binary", async (c) =>
    c.json({ size: (await c.req.arrayBuffer()).byteLength }),
  );
  app.post("/text", async (c) =>
    c.json({ length: (await c.req.text()).length }),
  );
  app.get("/async", async (c) => {
    await null;
    return c.text("ok");
  });
  app.get("/headers", (c) => {
    c.header(
      "access-control-allow-origin",
      HEADERS["access-control-allow-origin"],
    );
    c.header("vary", HEADERS.vary);
    return c.text("ok");
  });
  app.post(
    "/validated/:id",
    zValidator("json", ValidatedBody),
    zValidator("query", ValidatedQuery),
    (c) =>
      c.json(
        validatedReply(
          c.req.param("id"),
          c.req.valid("query"),
          c.req.valid("json"),
        ),
      ),
  );
  for (let i = 0; i < ROUTES; i++) {
    app.get(`/r${i}/:id`, (c) => c.text(`r${i}:${c.req.param("id")}`));
  }
  return Bun.serve({ port: 0, fetch: app.fetch }).port!;
}

if (import.meta.main) {
  await serve(start);
}
