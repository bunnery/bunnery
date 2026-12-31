/**
 * A mark on an error whose retry the remote executor already decided: the
 * outcome's `status` said `failed`, so the attempt is retried as the job's
 * attempts and backoff say, whatever the error's name. The worker otherwise
 * ends retries for an error named like `UnrecoverableJobError`, since an
 * error rebuilt from its serialized form is no longer an instance of its
 * class. Internal.
 */
export const RETRY_DECIDED: unique symbol = Symbol.for(
  "@bunnery/jobs.retryDecided",
);

/** Marks `error` as one to retry by its attempts, and returns it. */
export function markRetryable<T extends Error>(error: T): T {
  Object.defineProperty(error, RETRY_DECIDED, { value: true });
  return error;
}

/** Whether `error` carries {@link RETRY_DECIDED}. */
export function retryDecided(
  error: unknown,
): error is { readonly [RETRY_DECIDED]: true } {
  return (
    typeof error === "object" &&
    error !== null &&
    RETRY_DECIDED in error &&
    error[RETRY_DECIDED] === true
  );
}
