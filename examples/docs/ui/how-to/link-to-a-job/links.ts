import { encodeJobId } from "@bunnery/jobs/api/contract";

// Where your app serves the dashboard.
const dashboard = "http://localhost:3000/admin/jobs";
const part = encodeURIComponent;

/** One job's page. A job id may hold `/`, `?` or `#`. */
export const jobLink = (queue: string, id: string) =>
  `${dashboard}/queues/${part(queue)}/jobs/${encodeJobId(id)}`;

/** A queue's jobs on one tab: "dead", "failed" (Retrying), … */
export const queueLink = (queue: string, state: string) =>
  `${dashboard}/queues/${part(queue)}?state=${part(state)}`;

/** One worker key's page: its instances, settings and jobs. */
export const workerLink = (queue: string, key: string) =>
  `${dashboard}/workers/${part(queue)}/${part(key)}`;

/** A runner's page, with one run's log open. */
export const runLogLink = (runner: string, runId: string) =>
  `${dashboard}/runners/${part(runner)}?logs=${part(runId)}`;

/** A live tail of one job's events. */
export const jobEventsLink = (queue: string, id: string) =>
  `${dashboard}/events?channel=${part(`queue/${queue}/job/${encodeJobId(id)}`)}`;
