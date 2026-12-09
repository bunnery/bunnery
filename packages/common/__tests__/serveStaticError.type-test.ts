/**
 * Compile-time assertions for `ServeStaticError`'s types: a generic
 * constructor over a non-generic instance type, as `lib.d.ts` types `Error`.
 * A constructed error keeps its literal status; `instanceof` narrows to the
 * three statuses, never to `any`; a subclass can fix its status. Checked by
 * `bun run check`. Every `@ts-expect-error` is a negative control.
 */
import { ServeStaticError } from "../lib/serveStatic";

type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
type Expect<T extends true> = T;
/** `true` for `any` alone. */
type IsAny<T> = 0 extends 1 & T ? true : false;

// A literal on construction, for both fields.
export const notFound = new ServeStaticError(404);
type _literal = Expect<Equal<typeof notFound.status, 404>>;
type _literalCode = Expect<Equal<typeof notFound.statusCode, 404>>;
type _literalControl = Expect<
  // @ts-expect-error the literal, not the union
  Equal<typeof notFound.status, 400 | 403 | 404>
>;
// @ts-expect-error only 400, 403 and 404
export const refused = new ServeStaticError(500);

// instanceof narrows to the union, from unknown and from Error.
export function fromUnknown(error: unknown): 400 | 403 | 404 | undefined {
  if (error instanceof ServeStaticError) {
    type _union = Expect<Equal<typeof error.status, 400 | 403 | 404>>;
    type _notAny = Expect<Equal<IsAny<typeof error.status>, false>>;
    type _unionControl = Expect<
      // @ts-expect-error the union, not any
      Equal<typeof error.status, any>
    >;
    return error.status;
  }
  return undefined;
}
export function fromError(error: Error): 400 | 403 | 404 | undefined {
  if (error instanceof ServeStaticError) {
    type _union = Expect<Equal<typeof error.status, 400 | 403 | 404>>;
    type _notAny = Expect<Equal<IsAny<typeof error.statusCode>, false>>;
    // @ts-expect-error status is never a string
    const _text: string = error.status;
    return error.status;
  }
  return undefined;
}

// A subclass can fix its status.
export class Forbidden extends ServeStaticError<403> {}
export const forbidden = new Forbidden(403);
type _sub = Expect<Equal<typeof forbidden.status, 403>>;
// @ts-expect-error the subclass takes 403 alone
export const wrongSub = new Forbidden(404);
type _subInstance = Expect<
  Equal<typeof forbidden extends ServeStaticError ? true : false, true>
>;
