import type { Jsonify } from "@bunnery/client";
import type {
  AddFlowResult,
  Error as WireError,
  Job,
  JobPage,
  Routes,
  RunnerInfo,
  RunRecord,
} from "./routes.gen";
import type {
  DriverCapabilitiesDto,
  JobCountsDto,
  OverviewDto,
  PermissionsDto,
  QueueListDto,
  QueuePausedDto,
  QueueThroughputDto,
  ThroughputBucketDto,
  WorkerListDto,
} from "@bunnery/jobs/api/contract";

/**
 * Request and response shapes of the @bunnery/jobs management API.
 *
 * They are the package's own types, from its browser-safe
 * `@bunnery/jobs/api/contract` entry, so they cannot drift from what
 * the server sends. The aliases below keep the names the app's screens were
 * written against; new code may use the contract's names (`…Dto` responses,
 * `…Body` request bodies, `…Query` queries) directly.
 */
export type * from "@bunnery/jobs/api/contract";

// The answers that carry a serialised error are typed as the API's OpenAPI
// document describes them (`routes.gen.ts`), which is what the typed client
// hands back: the document leaves an error's `cause` as any JSON value (its
// schema builder cannot express the recursion), where the contract types it
// as another error. Read a cause with `causeOf` (`screens/job/errorChain.ts`).

/** A serialised error; its `cause` is any JSON value, an error-shaped one in practice. */
export type ErrorDto = Jsonify<WireError>;
/** One job. */
export type JobDto = Jsonify<Job>;
/** One page of a queue's jobs. */
export type JobPageDto = Jsonify<JobPage>;
/** `GET /queues/:queue/jobs/:id/children`. */
export type ChildrenDto = Jsonify<
  Routes["GET /queues/:queue/jobs/:id/children"]["responses"][200]
>;
/** One child of a job. */
export type ChildDto = ChildrenDto["children"][number];
/** `POST /queues/:queue/jobs`: `201` when added, `200` when the `jobId` already existed. */
export type AddJobResultDto = Jsonify<
  Routes["POST /queues/:queue/jobs"]["responses"][200 | 201]
>;
/** `POST /queues/:queue/flows`. */
export type AddFlowResultDto = Jsonify<AddFlowResult>;
/** One run of a runner. */
export type RunRecordDto = Jsonify<RunRecord>;
/** One runner. */
export type RunnerInfoDto = Jsonify<RunnerInfo>;
/** `GET /runners/:runner/history`. */
export type RunnerHistoryDto = Jsonify<
  Routes["GET /runners/:runner/history"]["responses"][200]
>;

// The bodies that carry a job's payload, likewise: the document types
// `data` as a JSON value, which is what the API accepts.

/** `POST /queues/:queue/jobs`. */
export type AddJobBody = Routes["POST /queues/:queue/jobs"]["body"];
/** `POST /queues/:queue/flows`: one job of a flow and the jobs it waits on. */
export type AddFlowNodeBody = Routes["POST /queues/:queue/flows"]["body"];
/** `POST /queues/:queue/flows`. */
export type AddFlowBody = AddFlowNodeBody;
/** `PATCH /queues/:queue/jobs/:id`. */
export type UpdateJobBody = Routes["PATCH /queues/:queue/jobs/:id"]["body"];
/** `POST /runners/:runner/trigger`: `args` are the run's arguments, a JSON value. */
export type TriggerRunnerBody = NonNullable<
  Routes["POST /runners/:runner/trigger"]["body"]
>;
/** `PATCH /queues/:queue/repeatables/:key`. */
export type UpdateRepeatableBody =
  Routes["PATCH /queues/:queue/repeatables/:key"]["body"];

/** `GET /overview`. */
export type Overview = OverviewDto;
/** `GET /queues`. */
export type QueueList = QueueListDto;
/** `GET /queues/:queue/throughput`. */
export type QueueThroughput = QueueThroughputDto;
/** One minute of throughput. */
export type ThroughputBucket = ThroughputBucketDto;
/** `GET /workers`. */
export type WorkerList = WorkerListDto;
/** `POST /queues/:queue/pause` and `/resume`. */
export type PausedResult = QueuePausedDto;
/** Jobs per state. */
export type JobCounts = JobCountsDto;
/** What a backend supports. */
export type DriverCapabilities = DriverCapabilitiesDto;
/** How events reach the API's process. */
export type EventsMode = DriverCapabilitiesDto["events"];

/**
 * `GET /meta/permissions`. The contract now types `actions` by action, with
 * pruned actions absent (read it as `actions[action] === true`).
 */
export type Permissions = PermissionsDto;
