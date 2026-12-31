import { Job } from "@bunnery/jobs";

/**
 * Whether a value is a @bunnery/jobs job. For a global `ContextIdStrategy`, which
 * receives the job here where it receives an HTTP request elsewhere:
 *
 * ```ts
 * attach(contextId, request) {
 *   const tenant = isBunJob<{ tenant: string }>(request) ? request.data.tenant : request.headers["x-tenant"];
 *   …
 * }
 * ```
 *
 * The guard checks that the value is a job, not what the job carries: name
 * the data type the job's schema checks, `isBunJob<{ tenant: string }>(…)`.
 * Its result is an untyped job's, `unknown`, unless named too.
 *
 * @param value What to test.
 */
export function isBunJob<TData, TResult = unknown>(
  value: unknown,
): value is Job<TData, TResult> {
  return value instanceof Job;
}
