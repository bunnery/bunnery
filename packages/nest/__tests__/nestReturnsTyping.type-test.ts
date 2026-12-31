/**
 * Compile-time assertions that the Nest adapter's verb methods check a
 * `returns()` handler as @bunnery/common's do: against a validator's
 * `responses`, a `returns(table, handler)` with `req` typed from the path,
 * and a marked handler refused where no typed overload takes it. Checked by
 * `bun check`, not `bun test`. Every `@ts-expect-error` is a negative
 * control.
 */
import type { RouterHandler, StandardSchemaV1 } from "@bunnery/common";
import { reply, returns, validate } from "@bunnery/common";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";

declare const User: StandardSchemaV1<unknown, { id: string }>;
declare const NotFound: StandardSchemaV1<unknown, { code: "NOT_FOUND" }>;

const adapter = new BunHttpAdapter(0);

// Held to the validator's responses.
adapter.get(
  "/users/:id",
  validate({}, { responses: { 200: User, 404: NotFound } }),
  returns((req) =>
    req.params.id === "x"
      ? reply(404, { code: "NOT_FOUND" })
      : { id: req.params.id },
  ),
);
// Each refused call fits on the line its directive covers: TypeScript 6
// reports a refused overload at the method, 7 at the argument.
const only200 = validate({}, { responses: { 200: User } });
const notFound = returns(() => reply(404, { code: "NOT_FOUND" }));
const drifting = returns(() => ({ id: 1 }));
// @ts-expect-error the returned body drifts from the declared 200
adapter.get("/drift", only200, drifting);
// @ts-expect-error a reply whose status the validator does not declare
adapter.get("/undeclared", only200, notFound);

// A table, req typed from the path.
adapter.get(
  "/tabled/:id",
  returns({ 200: User, 404: NotFound }, (req) =>
    req.params.id === "x"
      ? reply(404, { code: "NOT_FOUND" })
      : { id: req.params.id },
  ),
);

// No responses declared: anything a returns() handler returns compiles.
adapter.get(
  "/free",
  validate({}),
  returns(() => ({ id: 1 })),
);

// More callbacks than the typed overloads take: refused, then the cast.
const middleware: RouterHandler = (_req, _res, next) => next();
const ten = [
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
] as const;
const late = returns(() => 1);
// @ts-expect-error ten callbacks before a marked handler
adapter.get("/long", ...ten, late);
adapter.get(
  "/long",
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  returns(() => 1) as RouterHandler,
);
