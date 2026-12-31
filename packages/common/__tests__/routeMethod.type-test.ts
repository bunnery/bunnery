/**
 * `req.route.method`: a verb's handler sees its method as a string, an
 * `all()` handler `undefined`, and middleware whatever route ran last, if any.
 */
import { BunRouter } from "../lib/BunRouter";
import type { RouteMethod } from "../lib/utils/route";
import { Route } from "../lib/utils/route";

type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
type Expect<T extends true> = T;
/** `A` and `B` accept each other (an intersection such as `RouteMethod & string` is `string`). */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

const router = new BunRouter();

router.get("/verb", (req, res) => {
  type _method = Expect<Same<typeof req.route.method, string>>;
  res.send(req.route.method.toLowerCase());
});

router.post("/users/:id", (req, res) => {
  type _method = Expect<Same<typeof req.route.method, string>>;
  return res.end();
});

router.all("/any", (req, res) => {
  type _method = Expect<Same<typeof req.route.method, undefined>>;
  return res.end();
});

router.use((req, _res, next) => {
  // Middleware may run before any route, or after one of any kind.
  type _route = Expect<
    Equal<
      typeof req.route,
      ReturnType<Route["match"]> extends infer M
        ? Exclude<M, false> | null | undefined
        : never
    >
  >;
  type _method = Expect<
    Equal<NonNullable<typeof req.route>["method"], RouteMethod>
  >;
  next();
});

// A route built by hand may hold several methods, or none.
export const route = new Route({ method: ["GET", "POST"], callbacks: [] });
type _routeMethod = Expect<Equal<typeof route.method, RouteMethod>>;
type _routePath = Expect<Equal<typeof route.path, string | null | undefined>>;
