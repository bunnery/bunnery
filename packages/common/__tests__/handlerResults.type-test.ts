/**
 * Compile-time assertions for what a route handler may return: anything
 * `res.send()` takes (`BunResponseBody`) or nothing, a promise of either, and
 * whatever `next()` answers. A symbol or a bigint, which the router cannot
 * send, is refused.
 *
 * Checked by `bun run check`, not `bun test`. Each `@ts-expect-error` is a
 * negative control: if the type it guards widened, the directive itself fails.
 */
import { BunRouter } from "../lib/BunRouter";
import { reply } from "../lib/reply";
import type { NextFunction, RouterHandler } from "../lib/types/general";

const router = new BunRouter();
const ok = Math.random() > 0.5;

router.get("/json", async (_req, res) => res.json({ a: 1 }));
router.get("/string", () => "x");
router.get("/boolean", () => true);
router.get("/number", () => 1);
router.get("/object", () => ({ a: 1 }));
router.get("/array", () => [1]);
router.get("/reply", () => reply(201, { created: true }));
router.get("/response", () => new Response("x"));
router.get("/nothing", () => {});
router.get("/null", () => null);
router.get("/async-nothing", async () => {});
router.get("/next", (_req, _res, next) => ok && next());
router.use((_req, _res, next) => next());
router.get(
  "/async-generator",
  () =>
    async function* () {
      yield "a";
    },
);

const handlers: RouterHandler[] = [
  (_req, res) => res.status(204).end(),
  (_req, _res, next) => next("route"),
];

// The router cannot send a symbol or a bigint.
// @ts-expect-error -- a symbol is not a body
router.get("/symbol", () => Symbol("x"));
// @ts-expect-error -- a bigint is not a body
router.get("/bigint", () => 1n);
// @ts-expect-error -- a symbol is not a body, as a handler either
const symbolHandler: RouterHandler = () => Symbol("x");

// `next()`'s own result fits any handler's.
const forward = (next: NextFunction): ReturnType<RouterHandler> => next();

export { forward, handlers, symbolHandler };
