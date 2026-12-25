/**
 * The labels of the spinners shown while a screen's or a section's code
 * loads (the kit's `onDemand`): in the first load, so each is read at render
 * in the locale shown.
 */
import type { LabelKeys, OnDemandMessage } from "../kit/onDemand";
import { defineMessages } from "../kit/i18n";

/** The loading labels' messages. */
export const LOADING_TEXT = defineMessages("jobs.loading", {
  /** The spinner's label while the code of `/queues` loads. */
  queues: "Loading the queues",
  /** The spinner's label while the code of `/queues/:queue` loads. */
  queue: "Loading the queue",
  /** The spinner's label while the code of `/queues/:queue/jobs/:id` loads. */
  job: "Loading the job",
  /** The spinner's label while the code of `/events` loads. */
  events: "Loading the events",
  /** The spinner's label while the code of `/docs` loads. */
  docs: "Loading the API docs",
  /** The spinner's label while the code of `/docs/http` loads. */
  httpDocs: "Loading the HTTP reference",
  /** The spinner's label while the code of `/docs/ws` loads. */
  wsDocs: "Loading the WebSocket reference",
  /** The spinner's label while the code of `/runners` loads. */
  runners: "Loading the runners",
  /** The spinner's label while the code of `/runners/:runner` loads. */
  runner: "Loading the runner",
  /** The spinner's label while the code of `/workers` loads. */
  workers: "Loading the workers",
  /** The spinner's label while the code of `/summon` loads. */
  summoning: "Loading the summon controllers",
  /** The spinner's label while the code of `/providers` loads. */
  providers: "Loading the providers",
  /** The spinner's label while the code of `/workers/:queue/:key` loads. */
  worker: "Loading the worker",
  /** The spinner's label while the code of the Overview's Runners section loads. */
  runnerAnalytics: "Loading runner analytics",
  /** The spinner's label while the code of the Overview's Workers section loads. */
  workerAnalytics: "Loading worker analytics",
  /** The spinner's label while the code of the Overview's "added in range, by state" group loads. */
  addedByState: "Loading jobs added in the range",
  /** The spinner's label while the code of a queue's job defaults panel loads. */
  jobDefaults: "Loading the job defaults",
  /** The spinner's label while the code of the add-flow dialog loads. */
  addFlow: "Loading the add-flow form",
});

/** The messages of {@link LOADING_TEXT}. */
type LoadingMessages = (typeof LOADING_TEXT)["messages"];

/** The loading label of the message at `key`, for `onDemand`. */
export function loading(
  key: LabelKeys<LoadingMessages>,
): OnDemandMessage<LoadingMessages> {
  return { text: LOADING_TEXT, key };
}
