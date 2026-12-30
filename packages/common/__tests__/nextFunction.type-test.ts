/**
 * Compile-time assertions for `next()`: it takes any value, as Express's
 * does, so an error handler passes on what it received with no cast.
 *
 * Checked by `bun run check`, not `bun test`. Each `@ts-expect-error` is a
 * negative control: if the type it guards widened, the directive itself fails.
 */
import { BunRouter } from "../lib/BunRouter";
import type {
  NextFunction,
  RouterErrorMiddlewareHandler,
} from "../lib/types/general";

const router = new BunRouter();

// An error handler passes on whatever it received.
const passOn: RouterErrorMiddlewareHandler = (error, _req, _res, next) =>
  next(error);
router.use(passOn);
router.use(((error, _req, _res, next) => {
  next(error);
}) satisfies RouterErrorMiddlewareHandler);

// The usual forms.
router.get("/a", (_req, _res, next) => next());
router.get("/b", (_req, _res, next) => next("route"));
router.get("/c", (_req, _res, next) => next("router"));
router.get("/d", (_req, _res, next) => next(new Error("x")));

declare const next: NextFunction;
const thrown: unknown = Symbol("anything");
const taken: boolean | void = next(thrown);
export { taken };

// Negative controls: the argument is checked against a named type, and the
// result is still `boolean | void`.
// @ts-expect-error "x" is not a number
next<number>("x");
// @ts-expect-error next answers boolean | void, not a string
const wrong: string = next();
export { wrong };
