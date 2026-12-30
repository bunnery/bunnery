import type { ApiClient } from "./client";
import type { QueueDemandDto, QueueDemandListDto } from "./types";
import { queryKeys } from "./queryKeys";
import { checkShape, isList, isRecord } from "./shape";
import { typedModule } from "./typedModule";

/**
 * A queue's demand: what a scaler polls to decide how many workers to run
 * (`GET /queues/:queue/demand`, and `GET /demand` for several queues).
 *
 * Both routes are served wherever `features.demand` is true — every backend
 * except `runner` mode — but not every backend can count directly: an answer
 * says so itself (`exact: false`), and `/meta` has no signal for it, so the
 * UI reads it from each answer rather than assuming.
 */

/** The path segment of a queue name. */
function segment(value: string): string {
  return encodeURIComponent(value);
}

/** `GET /queues/:queue/demand`, relative to the API base. */
export function demandPath(queue: string): string {
  return `/queues/${segment(queue)}/demand`;
}

/** Query keys of the demand reads. */
export const demandKeys = {
  /** `GET /queues/:queue/demand`. */
  queue: (queue: string) => [...queryKeys.queue(queue), "demand"] as const,
  /** `GET /demand?queues=…` for these queues, in this order. */
  list: (queues: readonly string[]) => ["demand", "list", queues] as const,
};

/** Whether `value` has the numeric fields every demand answer carries. */
function isDemand(fields: QueueDemandDto): boolean {
  return (
    typeof fields.queue === "string" &&
    typeof fields.paused === "boolean" &&
    typeof fields.exact === "boolean" &&
    typeof fields.capped === "boolean" &&
    [
      fields.at,
      fields.waiting,
      fields.dueNow,
      fields.stalled,
      fields.active,
      fields.workers,
      fields.demand,
      fields.outstanding,
    ].every((count) => typeof count === "number")
  );
}

/** `GET /queues/:queue/demand` (JSON). */
export async function getQueueDemand(
  api: ApiClient,
  queue: string,
  signal?: AbortSignal,
): Promise<QueueDemandDto> {
  const { dataOf, typedApi } = await typedModule();
  const path = demandPath(queue);
  const body = await dataOf(
    typedApi(api).client.get("/queues/:queue/demand", {
      params: { queue },
      query: { format: "json" },
      signal,
    }),
    path,
  );
  // The route also answers Prometheus text (`?format=prometheus`); asked
  // for JSON, text is an unexpected answer, which `checkShape` refuses.
  return checkShape(body, isDemand, "a queue's demand", path);
}

/**
 * `GET /demand` for `queues`, sent as repeated `queues` keys, so a name with
 * a comma in it is not split. A queue the caller cannot see is left out of
 * the answer, never an error.
 */
export async function listQueueDemand(
  api: ApiClient,
  queues: readonly string[],
  signal?: AbortSignal,
): Promise<QueueDemandListDto> {
  const { dataOf, typedApi } = await typedModule();
  const path = "/demand";
  const body = await dataOf(
    typedApi(api).client.get("/demand", {
      query: { format: "json", queues: [...queues] },
      signal,
    }),
    path,
  );
  return checkShape(
    body,
    (fields) =>
      isList(fields.queues) &&
      typeof fields.truncated === "boolean" &&
      fields.queues.every((item) => isRecord(item) && isDemand(item)),
    "the queues' demand",
    path,
  );
}

/**
 * The absolute URLs a scaler reads a queue's demand from: JSON (a KEDA
 * `metrics-api` scaler, an ACA event job) and the Prometheus exposition.
 * Built on the page's origin when the API base is a path.
 */
export function demandUrls(
  apiBase: string,
  queue: string,
  origin: string,
): { json: string; prometheus: string } {
  const url = new URL(
    `${apiBase.replace(/\/$/, "")}${demandPath(queue)}`,
    origin,
  );
  const prometheus = new URL(url);
  prometheus.searchParams.set("format", "prometheus");
  return { json: url.href, prometheus: prometheus.href };
}
