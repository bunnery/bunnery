/**
 * A watcher that survives its own restart: `position()` saved to a file, and
 * `resumeFrom` on the next run of `connectJobsLive()`.
 *
 * ```bash
 * bun 11-management-api/live-client-resume.ts
 * EXAMPLE_DRIVER=redis EXAMPLE_REDIS_URL=redis://localhost:6379/13 \
 *   bun 11-management-api/live-client-resume.ts
 * ```
 *
 * Each "run" here is one client, as each start of a real process would be.
 * What it shows:
 *
 * - **A restart misses nothing the server still holds:** the next run passes
 *   the saved position as `resumeFrom`, and the server replays the events
 *   made while it was down.
 * - **At least once:** an event handled after the last save arrives again,
 *   so the handler is idempotent.
 * - **The limits are gaps, never a silent loss:** down for longer than the
 *   server's `websocket.replay` buffer holds, the run is told
 *   `resume-expired`; against a restarted API (a new `epoch`),
 *   `epoch-changed`. It reads the queue again then.
 * - **The client never writes the position itself:** the app chooses where
 *   (a file here, a database row in a real service) and when (after each
 *   event it has handled).
 *
 * While the watcher is down, the API is not: it reads the events from the
 * jobs' driver as they are published, at once on memory and on a SQL
 * driver's next poll. So each "down" step adds its jobs and waits until a
 * second client, connected all along, has seen the last of them: only then
 * does the API's buffer hold them, and the next run resumes past them.
 */
import type { JobsLivePosition } from "@bunnery/jobs/api/contract";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { connectJobsLive, jobsLiveChannels } from "@bunnery/jobs/api/contract";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("The management API: a watcher that resumes after its restart");

/* ------------------------------------------------------------------ */
step("An API whose socket keeps the last 20 events for a resume");

const jobs = new BunJobs({
  namespace: exampleNamespace("live-resume"),
  driver: exampleDriver(),
  publishEvents: true,
});
const emails = jobs.queue("emails");

/** Serves the API on `port` (0: any); a second call is a restarted API. */
async function serve(port = 0) {
  const api = createJobsApi({
    jobs,
    basePath: "/admin/jobs",
    // A real deployment decides from a session or a token.
    authorize: () => true,
    websocket: { replay: { size: 20, maxAgeMs: 60_000 } },
  });
  const adapter = new BunHttpAdapter(0);
  adapter.use(api.basePath, api.router);
  api.websocket!.attach(adapter);
  const server = await adapter.listen(port);
  return {
    port: server.port!,
    close: async () => {
      await api.close();
      await adapter.close();
    },
  };
}
let api = await serve();
const url = () => `ws://127.0.0.1:${api.port}/admin/jobs/ws`;

const folder = await mkdtemp(join(tmpdir(), "live-resume-"));
const file = join(folder, "position.json");

/** What one run saw. */
interface Run {
  /** Job ids of the `added` events it handled. */
  handled: string[];
  /** The reasons of the gaps it was told of. */
  gaps: string[];
}

/**
 * One run of the watcher: reads the saved position, connects from it, and
 * saves the position after each event it handles, until `stop` says so.
 * `onReady` hears when the server holds its subscription.
 */
async function run(
  stop: (seen: Run) => boolean,
  save: (id: string) => boolean = () => true,
  onReady: () => void = () => {},
): Promise<Run> {
  const saved = (await Bun.file(file)
    .json()
    .catch(() => undefined)) as JobsLivePosition | undefined;
  const seen: Run = { handled: [], gaps: [] };
  const live = connectJobsLive({ url: url(), resumeFrom: saved });
  /** The last save, awaited before the run stops. */
  let writing: Promise<unknown> = Promise.resolve();
  // In the same tick as connectJobsLive(), so the resume covers it.
  const subscription = live.subscribe([jobsLiveChannels.queue("emails")], {
    events: ["added"],
    onEvent: (event) => {
      seen.handled.push(event.id ?? "");
      if (save(event.id ?? ""))
        writing = Bun.write(file, JSON.stringify(live.position()));
    },
    onGap: (gap) => seen.gaps.push(gap.reason),
  });
  void subscription.ready.then(onReady, () => {});
  await waitFor("the run's events", () => stop(seen));
  // Finish the save in flight, then stop as a process would.
  await writing;
  live.close();
  return seen;
}

/**
 * Adds jobs while the watcher is down, and waits until the API has their
 * events: a second client, connected throughout, has seen the last one.
 */
async function whileDown(ids: string[]): Promise<void> {
  const observer = connectJobsLive({ url: url() });
  const seen = new Set<string>();
  const subscription = observer.subscribe([jobsLiveChannels.queue("emails")], {
    events: ["added"],
    onEvent: (event) => seen.add(event.id ?? ""),
  });
  await subscription.ready;
  for (const id of ids) await emails.add("send", {}, { jobId: id });
  await waitFor("the API to have the jobs' events", () =>
    seen.has(ids.at(-1)!),
  );
  observer.close();
}

/* ------------------------------------------------------------------ */
step("Run 1: handles the first job, saves its position, stops");

let subscribed!: () => void;
const held = new Promise<void>((resolve) => (subscribed = resolve));
const first = run(
  (seen) => seen.handled.length === 1,
  undefined,
  () => subscribed(),
);
// The first run has no position: it sees events from now, so wait until the
// server holds its subscription (`ready`).
await held;
await emails.add("send", {}, { jobId: "j1" });
const run1 = await first;
show("run 1", run1);
checkEqual("handled j1", run1.handled, ["j1"]);
const saved = (await Bun.file(file).json()) as JobsLivePosition;
show("saved", saved);
check("its position is saved", saved.seq > 0);

/* ------------------------------------------------------------------ */
step("Down: two jobs. Run 2 gets both, and stops before saving the second");

await whileDown(["j2", "j3"]);
const run2 = await run(
  (seen) => seen.handled.length === 2,
  (id) => id !== "j3",
);
show("run 2", run2);
checkEqual("replayed what it missed, without a gap", run2, {
  handled: ["j2", "j3"],
  gaps: [],
});

/* ------------------------------------------------------------------ */
step("Run 3: j3, handled but not saved, comes again: at least once");

const run3 = await run((seen) => seen.handled.length === 1);
checkEqual("j3 again", run3.handled, ["j3"]);

/* ------------------------------------------------------------------ */
step("Down for longer than the replay buffer: resume-expired");

await whileDown(Array.from({ length: 27 }, (_, index) => `j${index + 4}`));
const run4 = await run((seen) => seen.gaps.length === 1);
show("run 4", run4);
checkEqual("told of the gap", run4.gaps, ["resume-expired"]);
// What it missed is in the queue: a real watcher reads it again (over the
// API's HTTP routes), rather than trusting the events.
checkEqual("so it reads the queue again", await emails.count("waiting"), 30);

/* ------------------------------------------------------------------ */
step("The API restarts while the watcher is down: epoch-changed");

const port = api.port;
await api.close();
api = await serve(port);
const run5 = await run((seen) => seen.gaps.length === 1);
checkEqual("told of the new epoch", run5.gaps, ["epoch-changed"]);

await api.close();
await rm(folder, { recursive: true, force: true });
await jobs.purge();
await jobs.close();
summary();
