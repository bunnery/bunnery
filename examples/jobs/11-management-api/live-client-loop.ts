/**
 * The live events as a loop: `live.events()` of `connectJobsLive()`, an async
 * iterator for `for await`.
 *
 * ```bash
 * bun 11-management-api/live-client-loop.ts
 * EXAMPLE_DRIVER=redis EXAMPLE_REDIS_URL=redis://localhost:6379/13 \
 *   bun 11-management-api/live-client-loop.ts
 * ```
 *
 * `live-client.ts` hands each event to a callback. Here a loop reads them, and
 * the loop's own shape does the rest:
 *
 * - **Events and gaps in one loop:** each item is `{ kind: "event" }` or
 *   `{ kind: "gap" }`, in the order they came, so the loop refetches where
 *   events may be missing without a second callback.
 * - **`break` unsubscribes,** and so does an `AbortSignal` passed as `signal`:
 *   the server stops sending that channel's events.
 * - **`close()` ends the loop** quietly, after the items already waiting.
 * - **A slow loop never slows the socket:** items wait in a buffer of
 *   `maxBuffered`; past it the oldest give way to one `slow-consumer` gap.
 */
import type { JobsLiveItem } from "@bunnery/jobs/api/contract";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { connectJobsLive, jobsLiveChannels } from "@bunnery/jobs/api/contract";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("The management API: the live events as a loop");

/* ------------------------------------------------------------------ */
step("An API with a socket");

const jobs = new BunJobs({
  namespace: exampleNamespace("live-loop"),
  driver: exampleDriver(),
  publishEvents: true,
});
const billing = jobs.queue("billing");

/** The channels the server authorized a subscription to, in order. */
const authorized: string[] = [];
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs",
  authorize: (_req, context) => {
    if (context.action === "events.subscribe" && context.channel)
      authorized.push(context.channel);
    return true;
  },
  websocket: { heartbeatMs: 200 },
});
const adapter = new BunHttpAdapter(0);
adapter.use(api.basePath, api.router);
api.websocket!.attach(adapter);
const server = await adapter.listen(0);

/** Waits until the server holds the `times`-th subscription to `channel`. */
async function held(channel: string, times: number): Promise<void> {
  await waitFor(
    `subscription ${times} to ${channel}`,
    () => authorized.filter((one) => one === channel).length >= times,
  );
  // Held a moment after it is authorized; an event made before is not sent.
  await Bun.sleep(20);
}

/** The `op` of each frame the client sent: `subscribe`, `unsubscribe`, … */
const sent: string[] = [];
const live = connectJobsLive({
  url: `ws://127.0.0.1:${server.port}${api.basePath}/ws`,
  // Records what the client sends, to see the unsubscribes.
  createSocket: (url, protocols) => {
    const socket = new WebSocket(url, [...protocols]);
    const send = socket.send.bind(socket);
    socket.send = (data) => {
      if (typeof data === "string")
        sent.push((JSON.parse(data) as { op: string }).op);
      send(data);
    };
    return socket;
  },
});
/** How many `unsubscribe` frames the client has sent. */
const unsubscribes = () => sent.filter((op) => op === "unsubscribe").length;
const channel = jobsLiveChannels.queue("billing");
/** An item as one word: the job id, or `gap:<reason>`. */
const label = (item: JobsLiveItem) =>
  item.kind === "event" ? (item.event.id ?? "") : `gap:${item.gap.reason}`;

/* ------------------------------------------------------------------ */
step("for await, and break: the loop reads two jobs and leaves");

const read: string[] = [];
const loop = (async () => {
  for await (const item of live.events([channel], { events: ["added"] })) {
    read.push(label(item));
    if (read.length === 2) break;
  }
})();
await held(channel, 1);
for (const id of ["a1", "a2", "a3"])
  await billing.add("invoice", {}, { jobId: id });
await loop;
show("read", read);
checkEqual("the first two, in order", read, ["a1", "a2"]);
await waitFor("the unsubscribe", () => unsubscribes() === 1);
checkEqual("break unsubscribed", unsubscribes(), 1);

/* ------------------------------------------------------------------ */
step("A slow loop: past maxBuffered, one gap stands for what was dropped");

// A callback on the same channel shows each event as it arrives, while the
// loop below has not read any of them yet.
let arrived = 0;
const counter = live.subscribe([channel], {
  events: ["added"],
  // The new subscription resumes after the last event seen, so a3 arrives
  // too: count the six of this step.
  onEvent: (event) => {
    if (event.id?.startsWith("b")) arrived++;
  },
});
const slow = live.events([channel], { events: ["added"], maxBuffered: 3 });
await held(channel, 2);
for (const id of ["b1", "b2", "b3", "b4", "b5", "b6"])
  await billing.add("invoice", {}, { jobId: id });
await waitFor("the six events", () => arrived === 6);
const waiting: string[] = [];
for (let index = 0; index < 3; index++) {
  const next = await slow.next();
  if (!next.done) waiting.push(label(next.value));
}
show("what the slow loop reads", waiting);
checkEqual("the gap, then the newest two: three items at most", waiting, [
  "gap:slow-consumer",
  "b5",
  "b6",
]);
await slow.return?.();
counter.unsubscribe();
// The last two holds gone, the client unsubscribes the channel.
await waitFor("the unsubscribe", () => unsubscribes() === 2);

/* ------------------------------------------------------------------ */
step("An AbortSignal ends a waiting loop, and unsubscribes");

const controller = new AbortController();
const aborted = (async () => {
  let items = 0;
  for await (const _item of live.events([channel], {
    signal: controller.signal,
  }))
    items++;
  return items;
})();
await held(channel, 3);
controller.abort();
checkEqual("the loop ended, having read nothing", await aborted, 0);
await waitFor("the unsubscribe", () => unsubscribes() === 3);
checkEqual("the signal unsubscribed", unsubscribes(), 3);

/* ------------------------------------------------------------------ */
step("close() ends the loop quietly");

const lastItems: string[] = [];
const ended = (async () => {
  for await (const item of live.events([channel], { events: ["added"] }))
    lastItems.push(label(item));
})();
await held(channel, 4);
await billing.add("invoice", {}, { jobId: "c1" });
await waitFor("c1 to be read", () => lastItems.length === 1);
live.close();
await ended;
checkEqual("the loop read what came, then ended", lastItems, ["c1"]);
checkEqual("its state", live.snapshot().state, "closed");

await api.close();
await adapter.close();
await jobs.purge();
await jobs.close();
summary();
