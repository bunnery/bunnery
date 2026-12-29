/**
 * The strict-types ratchet's fixture for @bunnery/jobs and @bunnery/nest,
 * where an untyped job's `unknown` defaults are allowed. A line ending in
 * `// expect: <kinds>` must report exactly those kinds; every other line,
 * nothing.
 */
export interface Queue<TData = unknown, TResult = unknown> {
  data?: TData;
  result?: TResult;
}
export declare function handler<TArgs = unknown>(args: TArgs): void;
export interface AdHoc<TAdHocResult = unknown> {
  result?: TAdHocResult;
}
export declare function toQueue<TQueueData = unknown, TQueueResult = unknown>(
  data: TQueueData,
): TQueueResult;
export type Other<TOther = unknown> = TOther | undefined; // expect: unknown
export type Constrained<TData extends unknown = string> = TData; // expect: unknown
export type Untyped = Queue<unknown>; // expect: unknown
