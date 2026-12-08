/**
 * Compile-time checks for the upload interceptors' types (#882): each
 * factory answers `Type<NestInterceptor<unknown, unknown>>`, so a host can
 * hold and compose one without an `any` generic, and `nonMultipart` takes
 * only `"reject"` or `"pass"`. Checked by `bun run check` (`bun test` never
 * reads a `*.type-test.ts`); each `@ts-expect-error` is a negative control,
 * and an unused one is an error.
 */
import type {
  CallHandler,
  ExecutionContext,
  NestInterceptor,
  Type,
} from "@nestjs/common";
import type { Observable } from "rxjs";
import type {
  AnyFilesInterceptor,
  FileFieldsInterceptor,
  FilesInterceptor,
  NoFilesInterceptor,
} from "../lib/interceptors";
import type {
  MulterModuleOptions,
  NonMultipartPolicy,
} from "../lib/MulterModule";
import { FileInterceptor } from "../lib/index";

/** `true` when `A` and `B` are the same type. */
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
/** Compiles only for `true`. */
type Expect<T extends true> = T;
/** `true` when `T` is `any`. */
type IsAny<T> = 0 extends 1 & T ? true : false;

type Typed = Type<NestInterceptor<unknown, unknown>>;

export type _file = Expect<Equal<ReturnType<typeof FileInterceptor>, Typed>>;
export type _files = Expect<Equal<ReturnType<typeof FilesInterceptor>, Typed>>;
export type _fields = Expect<
  Equal<ReturnType<typeof FileFieldsInterceptor>, Typed>
>;
export type _any = Expect<Equal<ReturnType<typeof AnyFilesInterceptor>, Typed>>;
export type _none = Expect<Equal<ReturnType<typeof NoFilesInterceptor>, Typed>>;

/** A host's own interceptor delegating to one, with no `any` in sight. */
export class Delegating implements NestInterceptor<unknown, unknown> {
  /** The wrapped upload interceptor. */
  private readonly inner: NestInterceptor<unknown, unknown> =
    new (FileInterceptor("payslip", { nonMultipart: "pass" }))();

  intercept(
    context: ExecutionContext,
    next: CallHandler<unknown>,
  ): Observable<unknown> | Promise<Observable<unknown>> {
    return this.inner.intercept(context, next);
  }
}

/** What `intercept` gives back is not `any`. */
export type _notAny = Expect<
  Equal<
    IsAny<Awaited<ReturnType<NestInterceptor<unknown, unknown>["intercept"]>>>,
    false
  >
>;

export type _policy = Expect<Equal<NonMultipartPolicy, "reject" | "pass">>;
export const _pass: MulterModuleOptions = { nonMultipart: "pass" };
// @ts-expect-error -- only "reject" or "pass"
export const _typo: MulterModuleOptions = { nonMultipart: "allow" };
