/**
 * The jobs UI's words for the management API's error codes: one heading per
 * code, typed against the API's contract, so a code added there does not
 * compile here until it has words. The API answers in English, so these
 * are shown in every other language (each translated like any message),
 * and in English the API's own title is (each heading here is the title the
 * API gives it, which a test holds equal). Never bundled: a translation
 * reaches the page in its language's chunk, looked up by
 * `useDescribeJobsProblems` (`problemWords.ts`).
 */
import type { ApiInternalErrorCode } from "./api/types";
import type { UiErrorCode } from "./api/errors";
import { defineMessages } from "../kit/i18n/define";

/**
 * The codes worded by their own key: every one but the library codes the API
 * answers as a 500 (worded as `INTERNAL`, as the API titles them) and
 * `HTTP_<status>` (worded as `HTTP`).
 */
export type JobsWordedCode = Exclude<
  UiErrorCode,
  ApiInternalErrorCode | `HTTP_${number}`
>;

/** See the module's description. */
export const JOBS_PROBLEMS = defineMessages("jobs.problems", {
  /** The heading when the API answers UNAUTHORIZED. The API needs the reader to sign in. */
  UNAUTHORIZED: "Authentication required",
  /** The heading when the API answers FORBIDDEN. The reader is signed in but not allowed to do this. */
  FORBIDDEN: "Forbidden",
  /** The heading when the API answers NOT_FOUND. Something in front of the API answered 404. */
  NOT_FOUND: "Not found",
  /** The heading when the API answers RATE_LIMITED. The API or something in front of it is limiting requests. */
  RATE_LIMITED: "Too many requests",
  /** The heading when the API answers QUEUE_NOT_FOUND. */
  QUEUE_NOT_FOUND: "Queue not found",
  /** The heading when the API answers JOB_NOT_FOUND. */
  JOB_NOT_FOUND: "Job not found",
  /** The heading when the API answers RUNNER_NOT_FOUND. A runner is a scheduled or on-demand script. */
  RUNNER_NOT_FOUND: "Runner not found",
  /** The heading when the API answers RUN_NOT_FOUND. A run is one execution of a runner. */
  RUN_NOT_FOUND: "Run not found",
  /** The heading when the API answers REPEATABLE_NOT_FOUND. A repeatable job is a job a queue adds again on a schedule. */
  REPEATABLE_NOT_FOUND: "Repeatable job not found",
  /** The heading when the API answers WORKER_NOT_FOUND. */
  WORKER_NOT_FOUND: "Worker not found",
  /** The heading when the API answers PROVIDER_NOT_FOUND. A compute provider starts workers on a platform. */
  PROVIDER_NOT_FOUND: "Compute provider not found in this process",
  /** The heading when the API answers PROVIDER_SCHEMA_NOT_FOUND. */
  PROVIDER_SCHEMA_NOT_FOUND:
    "Compute provider has no JSON Schema for its config",
  /** The heading when the API answers WORKER_GONE. */
  WORKER_GONE: "Worker is no longer running",
  /** The heading when the API answers ROUTE_NOT_FOUND. The API has no route at the address the UI called: usually a UI newer than its API. */
  ROUTE_NOT_FOUND: "Route not found",
  /** The heading when the API answers INVALID_NAME. */
  INVALID_NAME: "Invalid name",
  /** The heading when the API answers INVALID_JSON. */
  INVALID_JSON: "Malformed JSON body",
  /** The heading when the API answers INVALID_SCHEDULE. A cron expression, an interval or a time. */
  INVALID_SCHEDULE: "Invalid schedule",
  /** The heading when the API answers JOB_STATE_CONFLICT. */
  JOB_STATE_CONFLICT: "Job is not in a state that allows this",
  /** The heading when the API answers JOB_ACTIVE. Active: a worker is running it now. */
  JOB_ACTIVE: "Job is active",
  /** The heading when the API answers RUNNER_NOT_LOCAL. */
  RUNNER_NOT_LOCAL: "Runner is not registered in this process",
  /** The heading when the API answers WORKER_STATE_CONFLICT. */
  WORKER_STATE_CONFLICT: "Worker is not in a state that allows this",
  /** The heading when the API answers WORKER_NOT_CONTROLLABLE. */
  WORKER_NOT_CONTROLLABLE: "Worker cannot be controlled remotely",
  /** The heading when the API answers WORKER_PERSISTENCE_NOT_ALLOWED. Stop persistence: whether a stop lasts past the worker's restart. */
  WORKER_PERSISTENCE_NOT_ALLOWED:
    "Worker does not allow the stop persistence to be overridden",
  /** The heading when the API answers CONTROL_CONTENDED. */
  CONTROL_CONTENDED: "Control state changed concurrently",
  /** The heading when the API answers CONFIG_NOT_ALLOWED. */
  CONFIG_NOT_ALLOWED: "Configuration is not allowed for this runner",
  /** The heading when the API answers RUNNER_NOT_CONFIGURABLE. */
  RUNNER_NOT_CONFIGURABLE: "Runner cannot be configured remotely",
  /** The heading when the API answers LOGS_NOT_RETAINED. */
  LOGS_NOT_RETAINED: "Run logs are not retained",
  /** The heading when the API answers OPERATION_IN_PROGRESS. */
  OPERATION_IN_PROGRESS: "Operation already in progress",
  /** The heading when the API answers DEFAULTS_CHANGED. */
  DEFAULTS_CHANGED: "Job defaults changed since they were confirmed",
  /** The heading when the API answers SUMMON_NOT_CONFIGURED. Summoning starts workers on demand. */
  SUMMON_NOT_CONFIGURED: "No summon controller runs here",
  /** The heading when the API answers SUMMON_MARKER_CONTENDED. */
  SUMMON_MARKER_CONTENDED: "Summon state kept changing concurrently",
  /** The heading when the API answers BULK_LIMIT. Ids: the jobs a bulk action names. */
  BULK_LIMIT: "Too many ids",
  /** The heading when the API answers RANGE_NOT_RETAINED. A time range of a chart or a list. */
  RANGE_NOT_RETAINED: "Range is older than the backend keeps",
  /** The heading when the API answers ARGS_NOT_ALLOWED. Arguments to a runner's script. */
  ARGS_NOT_ALLOWED: "Arguments are not allowed",
  /** The heading when the API answers NAME_NOT_ADDABLE. */
  NAME_NOT_ADDABLE: "Job name may not be added",
  /** The heading when the API answers CSRF_REJECTED. */
  CSRF_REJECTED: "Cross-site request rejected",
  /** The heading when the API answers ORIGIN_REJECTED. The page's address is not one the API accepts requests from. */
  ORIGIN_REJECTED: "Origin not allowed",
  /** The heading when the API answers CONNECTION_LIMIT. */
  CONNECTION_LIMIT: "Too many live-event connections",
  /** The heading when the API answers UNSUPPORTED_SUBPROTOCOL. */
  UNSUPPORTED_SUBPROTOCOL: "Unsupported WebSocket subprotocol",
  /** The heading when the API answers UNSUPPORTED_MEDIA_TYPE. */
  UNSUPPORTED_MEDIA_TYPE: "Unsupported media type",
  /** The heading when the API answers PAYLOAD_TOO_LARGE. */
  PAYLOAD_TOO_LARGE: "Payload too large",
  /** The heading when the API answers LIMITS_CONTENDED. */
  LIMITS_CONTENDED: "Limits changed concurrently",
  /** The heading when the API answers INVALID_ARGUMENT. */
  INVALID_ARGUMENT: "Invalid argument",
  /** The heading when the API answers NOT_SUPPORTED. The backend: the database or store the queues run on. */
  NOT_SUPPORTED: "Not supported by this backend",
  /** The heading when the API answers VALIDATION. */
  VALIDATION: "Request validation failed",
  /** The heading when the API answers SERIALIZATION. */
  SERIALIZATION: "Value is not JSON-serialisable",
  /** The heading when the API answers QUEUE_CLOSED. */
  QUEUE_CLOSED: "Queue is closed",
  /** The heading when the API answers WORKER_CLOSED. */
  WORKER_CLOSED: "Worker is closed",
  /** The heading when the API answers JOBS_CLOSED. The service's background-work context has shut down. */
  JOBS_CLOSED: "Jobs context is closed",
  /** The heading when the API answers QUEUE_FULL. */
  QUEUE_FULL: "Capacity exhausted",
  /** The heading when the API answers DRIVER_ERROR. */
  DRIVER_ERROR: "Backend unavailable",
  /** The heading when the API answers RUNNER_STOPPED. */
  RUNNER_STOPPED: "Runner is stopped",
  /** The heading when the API answers LOCK_UNAVAILABLE. */
  LOCK_UNAVAILABLE: "Lock is held elsewhere",
  /** The heading when the API answers LOCK_LOST. */
  LOCK_LOST: "Lock was lost",
  /** The heading when the API answers INTERNAL. Also the heading of every failure of a job or a runner the API answers as a 500. */
  INTERNAL: "Internal server error",
  /** The heading of a failed call: No answer arrived: offline, or the API is down. */
  NETWORK_ERROR: "The API could not be reached",
  /** The heading of a call whose answer was not JSON. */
  INVALID_RESPONSE: "The API answered something other than JSON",
  /** The heading of a failed call: The answer was JSON but lacked what the screen needs. */
  UNEXPECTED_RESPONSE: "The API answered an unexpected response",
  /** The heading of a failed call: The heading for an HTTP error the API did not explain (a proxy's, say); its status is shown beside it. */
  HTTP: "The request failed",
}) satisfies {
  readonly messages: Readonly<Record<JobsWordedCode | "HTTP", string>>;
};
