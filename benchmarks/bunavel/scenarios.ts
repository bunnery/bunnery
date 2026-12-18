/**
 * The shared route set as a bunavel application, for `../wrk.ts` and
 * `../coldstart.ts`. Written as a bunavel app is: a controller, a module,
 * the three `/mw` middleware through its `MiddlewareConsumer`, a generated
 * controller per `/r<i>/:id` route (as `../scenarios/nest-app.ts` does for
 * Nest), and the validated route's body and query checked by the route's own
 * Standard Schema options, with zod.
 *
 * Served from this directory (see `tsconfig.json`): bunavel uses standard
 * decorators.
 */
import type { Context, Ctx, MiddlewareConsumer, Next } from "bunavel";
import { Bunavel, Controller, Get, Module, Post } from "bunavel";
import {
  HEADERS,
  ROUTES,
  serve,
  ValidatedBody,
  ValidatedQuery,
  validatedReply,
} from "../scenarios/shared";

/** One `/mw` middleware: counts itself in the request's state. */
function bump(ctx: Context, next: Next) {
  ctx.state.set(
    "hits",
    ((ctx.state.get("hits") as number | undefined) ?? 0) + 1,
  );
  return next();
}

@Controller()
class BenchController {
  @Get("/static")
  static() {
    return "ok";
  }

  @Get("/assets/*path")
  assets() {
    return "ok";
  }

  @Get("/user/:id")
  user(ctx: Ctx<"/user/:id">) {
    return ctx.params.id;
  }

  @Get("/mw/hit")
  mw(ctx: Ctx<"/mw/hit">) {
    return `mw:${ctx.state.get("hits") as number}`;
  }

  @Get("/async")
  async asyncRoute() {
    await null;
    return "ok";
  }

  @Get("/headers")
  headers(ctx: Ctx<"/headers">) {
    ctx.header("content-type", HEADERS["content-type"]);
    ctx.header(
      "access-control-allow-origin",
      HEADERS["access-control-allow-origin"],
    );
    ctx.header("vary", HEADERS.vary);
    return "ok";
  }

  @Post("/json")
  async json(ctx: Ctx<"/json">) {
    const body = (await ctx.readBody()) as { n: number };
    return { ok: true, n: body.n };
  }

  @Post("/form")
  async form(ctx: Ctx<"/form">) {
    return await ctx.readBody();
  }

  @Post("/upload")
  async upload(ctx: Ctx<"/upload">) {
    const body = (await ctx.readBody()) as { field: string; file: File };
    return { field: body.field, size: body.file.size };
  }

  @Post("/binary")
  async binary(ctx: Ctx<"/binary">) {
    return { size: (await ctx.req.arrayBuffer()).byteLength };
  }

  @Post("/text")
  async text(ctx: Ctx<"/text">) {
    return { length: ((await ctx.readBody()) as string).length };
  }

  @Post("/validated/:id", { body: ValidatedBody, query: ValidatedQuery })
  validated(
    ctx: Ctx<
      "/validated/:id",
      { body: typeof ValidatedBody; query: typeof ValidatedQuery }
    >,
  ) {
    return validatedReply(ctx.params.id, ctx.query, ctx.body);
  }
}

/** The controller for `/r<i>/:id`. */
function routeController(i: number) {
  @Controller(`/r${i}`)
  class RouteController {
    @Get("/:id")
    handle(ctx: Ctx<"/:id">) {
      return `r${i}:${ctx.params.id}`;
    }
  }
  return RouteController;
}

export async function start(): Promise<number> {
  const controllers: (new () => object)[] = [BenchController];
  for (let i = 0; i < ROUTES; i++) controllers.push(routeController(i));

  @Module({ controllers })
  class AppModule {
    configure(consumer: MiddlewareConsumer) {
      consumer.apply(bump, bump, bump).forRoutes("/mw/*path");
    }
  }

  const app = await Bunavel.create(AppModule);
  const server = await app.listen({ port: 0, hostname: "127.0.0.1" });
  return server.port!;
}

if (import.meta.main) {
  await serve(start);
}
