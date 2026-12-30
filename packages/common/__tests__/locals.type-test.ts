/**
 * `res.locals`: typed by `BunLocals`, which an application or package
 * augments, or by a handler's own `TLocals`.
 */
import type { BunLocals, BunResponse } from "../lib/BunResponse";
import { BunRouter } from "../lib/BunRouter";

declare module "../lib/BunResponse" {
  interface BunLocals {
    /** Set by this type test only. */
    typeTestCount?: number;
  }
}

type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
type Expect<T extends true> = T;

const router = new BunRouter();

router.get("/augmented", (_req, res) => {
  // Each key is `undefined` until a layer sets it.
  type _count = Expect<
    Equal<typeof res.locals.typeTestCount, number | undefined>
  >;
  res.locals.typeTestCount = 1;
  // @ts-expect-error -- a key nobody declared is refused
  res.locals.undeclared = "x";
  // @ts-expect-error -- a declared key keeps its type
  res.locals.typeTestCount = "one";
  return res.end();
});

/** A handler naming locals of its own, beside the declared ones. */
interface AdminLocals extends BunLocals {
  admin: { id: string };
}

router.get(
  "/own",
  (_req, res: BunResponse<object | undefined, undefined, AdminLocals>) => {
    type _admin = Expect<
      Equal<typeof res.locals.admin, { id: string } | undefined>
    >;
    res.locals.admin = { id: "a1" };
    res.locals.typeTestCount = 2;
    return res.end();
  },
);
