/**
 * Compile-time assertions for `returns(handler)`: it gives the handler back
 * with its own type, so a route's typing reaches an inline handler through
 * it (`req.params` from the path, `req.query` from a validator), in a
 * router, an adapter and a `defineRoutes()` registry, and a 4-argument error
 * handler stays one. Checked by `bun run check` (`bun check`), never by
 * `bun test`. Every `@ts-expect-error` is a negative control: if the error
 * stops appearing, the check fails on the unused directive.
 */
import type { BunRequest } from "../lib/BunRequest";
import type { BunResponse } from "../lib/BunResponse";
import type {
  NextFunction,
  RouterErrorMiddlewareHandler,
} from "../lib/types/general";
import { z } from "zod";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { BunRouter } from "../lib/BunRouter";
import { validate } from "../lib/BunValidate";
import { defineRoutes } from "../lib/defineRoutes";
import { returns } from "../lib/returnValues";

type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
type Expect<T extends true> = T;

// The handler comes back with its own type.
const plain = (_req: BunRequest, _res: BunResponse) => ({ id: "1" });
export const marked = returns(plain);
type _same = Expect<Equal<typeof marked, typeof plain>>;
export const asyncMarked = returns(async () => [1, 2]);
type _async = Expect<Equal<ReturnType<typeof asyncMarked>, Promise<number[]>>>;
// @ts-expect-error not a function
returns({ id: "1" });

// The path's params reach an inline handler, on a router and an adapter.
const router = new BunRouter();
router.get(
  "/users/:id",
  returns((req) => {
    const id: string = req.params.id;
    // @ts-expect-error the path has no `name` param
    void req.params.name;
    // @ts-expect-error a param is a string
    const wrong: number = req.params.id;
    return { id, wrong };
  }),
);
const app = new BunHttpAdapter();
app.get(
  "/orders/:orderId",
  returns(async (req) => ({ orderId: req.params.orderId })),
);

// A validator's output reaches it too.
app.get(
  "/search",
  validate({ query: z.object({ page: z.coerce.number() }) }),
  returns((req) => {
    const page: number = req.query.page;
    // @ts-expect-error the coerced page is a number
    const text: string = req.query.page;
    return { page, text };
  }),
);

// In a registry.
export const users = defineRoutes("/users", (r) => ({
  get: r.get(
    "/:id",
    returns((req) => ({ id: req.params.id })),
  ),
}));

// A 4-argument error handler stays an error handler.
app.use(
  returns(((err: unknown, _req, res, _next) => {
    res.status(500);
    return { error: String(err) };
  }) satisfies RouterErrorMiddlewareHandler),
);
export const errorHandler = returns(
  (_err: unknown, _req: BunRequest, _res: BunResponse, _next: NextFunction) =>
    "x",
);
type _arity = Expect<Equal<Parameters<typeof errorHandler>["length"], 4>>;
