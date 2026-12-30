/**
 * The strict-types ratchet's fixture for shipped code outside @bunnery/jobs
 * and @bunnery/nest. A line ending in `// expect: <kinds>` must report
 * exactly those kinds (one per finding); every other line, nothing.
 * `strictTypes.test.ts` lints it with the rules forced on.
 */
export interface Foo {
  a: number;
}

declare function takes(text: string): void;

// Guards and assertion functions take `unknown`.
export declare function isFoo(value: unknown): value is Foo;
export declare function assertFoo(value: unknown): asserts value is Foo;
export interface Guards {
  isBar(value: unknown): value is Foo;
  readonly isBaz: (value: unknown) => value is Foo;
}

// Readers take `unknown` and return what they read.
export function readFoo(value: unknown): Foo {
  if (!isFoo(value)) throw new TypeError("not a Foo");
  return value;
}
export const decodeFoo = (raw: unknown): Foo => readFoo(raw);
export const parsers = { parseFoo: (raw: unknown): Foo => readFoo(raw) };
export class Coercers {
  readonly coerceFoo = (raw: unknown): Foo => readFoo(raw);
  validate(raw: unknown): Foo {
    return readFoo(raw);
  }
}
export interface ReaderShapes {
  check(raw: unknown): Foo;
  readonly readBar: (raw: unknown) => Foo;
}
export function readAll(readItem: (item: unknown) => Foo): Foo[] {
  return [readItem(1)];
}
export async function readLater(value: unknown): Promise<Foo> {
  return readFoo(await Promise.resolve(value));
}

// Not readers: the wrong return, or the wrong name.
export function checkVoid(value: unknown): void {} // expect: unknown
export declare function validateBoolean(value: unknown): boolean; // expect: unknown
export declare function readLoose(value: unknown): unknown; // expect: unknown, unknown
export interface NotReaders {
  handle(raw: unknown): Foo; // expect: unknown
}

// A caught error and a rejection reason.
export function caught(): void {
  try {
    takes("x");
  } catch (error: unknown) {
    void error;
  }
}
export const settled = Promise.resolve(1)
  .then(undefined, (reason: unknown) => reason)
  .catch((reason: unknown) => reason);

// Rest-tuple constraints and type-level computation.
export declare function spread<TArgs extends unknown[]>(...args: TArgs): void;
export declare function spreadFixed<TArgs extends readonly unknown[]>(
  ...args: TArgs
): void;
export type IsRecord<T> = T extends Record<string, unknown> ? true : false;
export type OrUnknown<T> = T extends object ? T : unknown;
export type Loose<T> = { [K in keyof T]: unknown };
export type Element<T> = T extends readonly (infer U extends unknown)[]
  ? U
  : never;

// A Standard Schema's unread side, as a type argument of StandardSchemaV1.
interface StandardSchemaV1<TInput, TOutput> {
  input: TInput;
  output: TOutput;
}
interface OtherSchema<TInput, TOutput> {
  input: TInput;
  output: TOutput;
}
export interface Schemas {
  producer?: StandardSchemaV1<Foo, unknown>;
  processor?: StandardSchemaV1<unknown, Foo>;
  other?: OtherSchema<Foo, unknown>; // expect: unknown
  nested?: StandardSchemaV1<Foo, unknown[]>; // expect: unknown
}

// Everything else is reported.
export const anyValue: any = 1; // expect: any
export const cast = JSON.parse("1") as number; // expect: assertion
export const bracket = <number>JSON.parse("1"); // expect: assertion
export const twice = "x" as unknown as Foo; // expect: assertion, assertion, unknown
export const asAny = "x" as any; // expect: any, assertion, unsafe-assignment
export const fixed = ["a", "b"] as const;
export const checked = { a: 1 } as const satisfies Foo;
export const notNull = [1].find(Boolean)!;
export interface Fields {
  value: unknown; // expect: unknown
  bag: Record<string, unknown>; // expect: unknown
}
export declare function rest(...args: unknown[]): void; // expect: unknown
export declare function self(this: unknown): void; // expect: unknown
export declare function constrained<T extends unknown>(value: T): T; // expect: unknown
export type Pair<TData = unknown, TResult = unknown> = [TData, TResult]; // expect: unknown, unknown
export type Settled = Promise<unknown>; // expect: unknown

// A directive with a reason silences a finding; the test holds it to exceptions.json.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the fixture's reviewed reason
export const silenced: any = 1;

// The implicit `any` rules.
export const parsed = JSON.parse("{}"); // expect: unsafe-assignment
export function member(): void {
  void parsed.field; // expect: unsafe-member-access
}
export function call(): void {
  parsed(); // expect: unsafe-call
}
export function back(): string {
  return parsed; // expect: unsafe-return
}
export function pass(): void {
  takes(parsed); // expect: unsafe-argument
}
