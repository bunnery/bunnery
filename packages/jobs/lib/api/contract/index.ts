/**
 * `@bunnery/jobs/api/contract`: the management API's wire contract, and a
 * client of its live socket, safe to import in a browser.
 *
 * Constants (action names, protocol version, socket subprotocol and close
 * codes, job states, event names), a named type for every HTTP request and
 * response, and every WebSocket frame and event; and `connectJobsLive()`,
 * which reads the live events, plain or encrypted. Nothing here imports a
 * driver, @bunnery/common, or any `node:*` or `bun:*` module — only its own
 * sibling files — so a client bundle stays free of the server. Nothing runs
 * at load either, so a bundle that imports only constants or types carries
 * none of the client. The server itself imports these constants from here,
 * so the two cannot disagree.
 */

export * from "./constants";
export { jobsLiveChannels } from "./live/channels";
export type {
  JobsLivePosition,
  JobsLiveReason,
  JobsLiveSnapshot,
  JobsLiveSocket,
  JobsLiveState,
} from "./live/client";
export { connectJobsLive } from "./live/connect";
export type {
  JobsLive,
  JobsLiveHandlers,
  JobsLiveOptions,
  JobsLiveSubscription,
} from "./live/connect";
export type { JobsLiveEncryptor } from "./live/encrypted";
export type { JobsLiveEventsOptions, JobsLiveItem } from "./live/events";
export { jobsLiveUrl } from "./live/url";
export type * from "./types";
export type * from "./ws";
