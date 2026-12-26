import { encodeJobId } from "../constants";

/**
 * The live socket's channel names, for `subscribe()`: the server's channel
 * families. A channel that carries a job's or a queue's name builds it as the
 * server reads it.
 */
export const jobsLiveChannels = {
  /** Every event, when the API's `websocket.mode` is `"both"`. */
  all: "all",
  /** Every queue event. */
  queues: "queues",
  /** Every runner event. */
  runners: "runners",
  /** One queue's events. */
  queue: (queue: string): `queue/${string}` => `queue/${queue}`,
  /** One job's events; the id is encoded as the server names it. */
  job: (queue: string, id: string): `queue/${string}/job/${string}` =>
    `queue/${queue}/job/${encodeJobId(id)}`,
  /** One runner's events. */
  runner: (runner: string): `runner/${string}` => `runner/${runner}`,
  /** Every worker event, in every queue. Worker events are kept off `all` and `queues`, so a dashboard does not receive control traffic. */
  workers: "workers",
  /** One queue's worker events. */
  queueWorkers: (queue: string): `queue/${string}/workers` =>
    `queue/${queue}/workers`,
} as const;
