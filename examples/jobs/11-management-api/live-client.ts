/**
 * The live-events client: `connectJobsLive()` of `@bunnery/jobs/api/contract`,
 * the one the jobs console uses, from your own program.
 *
 * ```bash
 * bun 11-management-api/live-client.ts
 * EXAMPLE_DRIVER=redis EXAMPLE_REDIS_URL=redis://localhost:6379/13 \
 *   bun 11-management-api/live-client.ts
 * ```
 *
 * `live-events.ts` speaks the socket's frames by hand. This client does that
 * for you: it says `hello`, subscribes, answers heartbeats, reconnects with
 * backoff, resumes after the last event it saw, and drops an event it has
 * already delivered. What it shows:
 *
 * - **The address from `/meta`:** `jobsLiveUrl(meta.websocket, apiUrl)`, so a
 *   socket on a path or a port of its own needs no hard-coded URL.
 * - **Channels by name:** `jobsLiveChannels.queue("billing")`, `.job(…)`,
 *   which encodes a job id with a `/` in it as the server names it.
 * - **A filter per subscription:** `events: ["completed"]` delivers only that
 *   type, and two subscriptions on one channel share one server subscription.
 * - **A refused channel** comes back in `onRejected`, and the others go on.
 * - **`unsubscribe()` and `close()`**, and `snapshot()` at each step.
 */
import type { EventWire, JobsLiveSnapshot } from "@bunnery/jobs/api/contract";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import {
  connectJobsLive,
  jobsLiveChannels,
  jobsLiveUrl,
} from "@bunnery/jobs/api/contract";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

/** What an invoice job carries. */
interface Invoice {
  /** The invoice to send. */
  invoiceId: string;
}

title("The management API: the live-events client");

/* ------------------------------------------------------------------ */
step("An API with a socket, and a worker to make events");

const jobs = new BunJobs({
  namespace: exampleNamespace("live-client"),
  driver: exampleDriver(),
  publishEvents: true,
});
const worker = jobs.worker<Invoice, { sent: true }>(
  "billing",
  async () => ({ sent: true }),
  { concurrency: 1, pollInterval: 25 },
);
const running = worker.run();

const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs",
  // A real deployment decides from a session or a token. This one refuses
  // the `secret` queue, to show a refused channel.
  authorize: (_req, context) => context.queue !== "secret",
  websocket: { heartbeatMs: 200, coalesceProgressMs: 0 },
});
const adapter = new BunHttpAdapter(0);
adapter.use(api.basePath, api.router);
api.websocket!.attach(adapter);
const server = await adapter.listen(0);
const apiUrl = `http://127.0.0.1:${server.port}${api.basePath}`;

/* ------------------------------------------------------------------ */
step("The socket's address, from /meta");

const meta = (await (await fetch(`${apiUrl}/meta`)).json()) as {
  websocket: { path: string; port: number | null } | null;
};
const url = jobsLiveUrl(meta.websocket!, apiUrl);
show("meta.websocket", meta.websocket);
checkEqual(
  "jobsLiveUrl turns the API's http: into ws:",
  url,
  `ws://127.0.0.1:${server.port}/admin/jobs/ws`,
);

/* ------------------------------------------------------------------ */
step("Connect, and watch the state");

const live = connectJobsLive({ url });
// It connects at once, so its first state is already "connecting".
const states: JobsLiveSnapshot["state"][] = [live.snapshot().state];
live.onChange((snapshot) => {
  if (states.at(-1) !== snapshot.state) states.push(snapshot.state);
});
await waitFor("the hello", () => live.snapshot().state === "live");
show("snapshot", live.snapshot());
check("a session id from the hello", typeof live.sessionId === "string");

/* ------------------------------------------------------------------ */
step("Subscribe: a channel each, with and without a filter");

const everything: string[] = [];
const all = live.subscribe([jobsLiveChannels.queue("billing")], {
  onEvent: (event) => void everything.push(event.type),
});
const finished: EventWire[] = [];
const onlyCompleted = live.subscribe([jobsLiveChannels.queue("billing")], {
  // Only this type reaches this subscription; `event` is typed for it.
  events: ["completed"],
  onEvent: (event) => void finished.push(event),
});
const oneJob: string[] = [];
live.subscribe([jobsLiveChannels.job("billing", "inv/1")], {
  onEvent: (event) => void oneJob.push(`${event.type}:${event.id}`),
});
const refused: string[] = [];
live.subscribe([jobsLiveChannels.queue("secret")], {
  onRejected: (rejected) => {
    for (const rejection of rejected) {
      refused.push(`${rejection.channel}:${rejection.code}`);
    }
  },
});
await waitFor("the refusal", () => refused.length > 0);
checkEqual("the secret queue is refused, alone", refused, [
  "queue/secret:FORBIDDEN",
]);

const billing = jobs.queue<Invoice>("billing");
await billing.add("send-invoice", { invoiceId: "inv/1" }, { jobId: "inv/1" });
await waitFor("the job to complete", () => finished.length === 1);
await waitFor("the job channel's completed", () =>
  oneJob.includes("completed:inv/1"),
);
show("every event on billing", everything);
check(
  "the unfiltered subscription saw the job added and completed",
  everything.includes("added") && everything.includes("completed"),
  everything,
);
checkEqual(
  "the filtered one saw only completed",
  finished.map((event) => event.type),
  ["completed"],
);
check(
  "the job channel saw that one job (its id has a /)",
  oneJob.every((entry) => entry.endsWith(":inv/1")),
  oneJob,
);

/* ------------------------------------------------------------------ */
step("Unsubscribe one, keep the other");

all.unsubscribe();
const before = everything.length;
await billing.add("send-invoice", { invoiceId: "inv/2" }, { jobId: "inv/2" });
await waitFor("the second completed", () => finished.length === 2);
checkEqual(
  "the ended subscription heard nothing more",
  everything.length,
  before,
);
onlyCompleted.unsubscribe();

/* ------------------------------------------------------------------ */
step("Close: the client stops and does not reconnect");

live.close();
await waitFor("the session to end", () => api.websocket!.sessions === 0);
show("snapshot", live.snapshot());
checkEqual("its state is closed", live.snapshot().state, "closed");
checkEqual("the states it went through", states, [
  "connecting",
  "live",
  "closed",
]);

await api.close();
await adapter.close();
await worker.close();
await running;
await jobs.purge();
await jobs.close();
summary();
