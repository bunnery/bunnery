import type { RunRecord } from "../drivers/index";
import type { TruncatedRunResult, TypedRunRecord } from "./types";

/**
 * A value as the type the runner's handler declares for it: its arguments
 * (a queued trigger's, stored by any process), its messages and its result,
 * which reach the runner from a child, a thread, a remote executor or the
 * store, and a registered runner, which `BunRunnerManager.get()`'s caller
 * names with the types it registered. Nothing at run time checks them: the
 * handler and the runner's type parameters are trusted to agree, as a typed
 * job's data is.
 */
export function readDeclared<TValue>(value: unknown): TValue {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a runner's arguments, messages and result, and a registered runner, are the types its handler declares; nothing checks them across the boundary
  return value as TValue;
}

/**
 * A stored run record with its result as the runner's declared result type,
 * or the marker `maxResultBytes` left in its place: a shallow copy.
 */
export function readTypedRunRecord<TResult>(
  record: RunRecord,
): TypedRunRecord<TResult> {
  const { result, ...rest } = record;
  return result === undefined
    ? rest
    : { ...rest, result: readDeclared<TResult | TruncatedRunResult>(result) };
}
