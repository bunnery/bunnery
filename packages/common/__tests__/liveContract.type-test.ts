/**
 * Compile-time checks that `liveContract`'s spec is readonly at every level
 * (checked by `bun run check`; `bun test` never reads a `*.type-test.ts`).
 * This holds the source; what ships in `dts/` is held by the repository's
 * `scripts/__tests__/declarationReadonly.test.ts`, since TypeScript 7's
 * declaration emit dropped the nested `readonly` here before `as const`.
 * Every `@ts-expect-error` is a negative control.
 */
import { liveContract } from "../lib/live/contract";

type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
type Expect<T extends true> = T;
/** `T` with its properties, and theirs, readonly. */
type ReadonlyTwoDeep<T> = {
  readonly [K in keyof T]: T[K] extends object
    ? { readonly [P in keyof T[K]]: T[K][P] }
    : T[K];
};

type Spec = typeof liveContract.spec;
export type SpecIsReadonly = Expect<Equal<Spec, ReadonlyTwoDeep<Spec>>>;
/** `Spec` with its own properties mutable: a different type. */
type Mutable = { -readonly [K in keyof Spec]: Spec[K] };
// @ts-expect-error a mutable copy is a different type
export type MutableIsNot = Expect<Equal<Spec, Mutable>>;

declare const subscribe: Spec["receives"]["subscribe"];
declare const hello: Spec["sends"]["hello"];
// @ts-expect-error a nested property of the spec is readonly
liveContract.spec.receives.subscribe = subscribe;
// @ts-expect-error a nested property of the spec is readonly
liveContract.spec.sends.hello = hello;
