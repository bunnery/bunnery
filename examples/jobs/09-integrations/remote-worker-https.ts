/**
 * A remote worker that reaches its executor through `httpsExecute`, the
 * built-in execute provider, with a platform's own header on every request.
 *
 * ```bash
 * bun 09-integrations/remote-worker-https.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/remote-worker-https.ts
 * ```
 *
 * `httpsExecute({ url, headers })` from `@bunnery/jobs/providers/https` does
 * what a plain `{ url }` target does, plus `headers`: here a gateway in front
 * of the executor wants `authorization: Bearer …`, the way a platform's own
 * authentication would. The worker still signs each request and verifies
 * each answer; the provider only carries them.
 *
 * It checks:
 *
 * - a job runs through the provider, and the gateway saw its header on the
 *   handshake, the buffering probe and the invoke; its answers stream
 *   (binding `http-stream`), as a plain `{ url }` target's do;
 * - the provider takes its own `url`, so the target refuses a second one;
 * - each config it refuses: `http:` to anything but a loopback address,
 *   credentials in the URL, a header the worker writes itself, an unknown key;
 * - the URL's fragment is dropped, and `describe()` says the scheme and host;
 * - a token the platform no longer accepts fails no job: the gateway's 401
 *   opens the breaker, its alert names something in front of the executor
 *   (not the worker's signature, which an executor's own 401 names), the job
 *   waits in its claim, and completes once the platform takes the token
 *   again;
 * - `GET /providers` lists it with `facets: ["execute"]`.
 */
import process from "node:process";
import { BunHttpAdapter } from "@bunnery/common";
import {
  BunJobs,
  ConfigError,
  createDriver,
  createJobsApi,
  JOBS_API_ACTIONS,
  JOBS_API_OPT_IN_ACTIONS,
} from "@bunnery/jobs";
import { httpsExecute } from "@bunnery/jobs/providers/https";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("A remote worker through httpsExecute");

// Both ends hold the same key, at least 32 bytes: `openssl rand -base64 48`.
const secret = "example-secret-not-a-real-one-0123456789";
// The platform's own token, which a gateway in front of the executor checks.
const platformToken = "platform-token-not-a-real-one";

// --- the executor, behind a gateway that wants a bearer token --------------

const executor = createRemoteExecutor({
  secret,
  name: "media-executor",
  handlers: {
    resize: async (job) => ({ width: (job.data as { width: number }).width }),
  },
});
/** The authorization header of each request the gateway saw. */
const seen: (string | null)[] = [];
/** The token the gateway accepts: step 5 rotates it on the platform's side. */
let accepted = platformToken;
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async (request) => {
    const authorization = request.headers.get("authorization");
    seen.push(authorization);
    return authorization === `Bearer ${accepted}`
      ? await executor(request)
      : new Response("Unauthorized", { status: 401 });
  },
});
const url = `http://127.0.0.1:${server.port}/jobs`; // http: to loopback only

// --- the worker, beside the store ------------------------------------------

const alerts: string[] = [];
const jobs = new BunJobs({
  namespace: exampleNamespace("remote-worker-https"),
  driver: createDriver(exampleDriver()),
  logger: (event) => {
    if (event.level === "error") {
      alerts.push(event.message);
    }
  },
});
const queue = jobs.queue("media");
const provider = httpsExecute({
  url,
  headers: { Authorization: `Bearer ${platformToken}` },
});
const worker = jobs.remoteWorker(
  "media",
  { provider, secret },
  { pollInterval: 10, maxBlock: 20 },
);
void worker.run();

/** The error a call threw, or `undefined`. */
function thrown(call: () => unknown): Error | undefined {
  try {
    call();
  } catch (error) {
    return error as Error;
  }
  return undefined;
}

/** A job's stored record, once it reaches `state`. */
async function settled(id: string, state: string) {
  await waitFor(`job ${id} ${state}`, async () => {
    return (await queue.getJob(id))?.state === state;
  });
  return (await queue.getJob(id))!;
}

try {
  step("1. A job runs through the provider, with the platform's header");
  const job = await queue.add("resize", { width: 640 });
  const done = await settled(job.id, "completed");
  checkEqual("the handler's result is the job's", done.returnValue, {
    width: 640,
  });
  checkEqual(
    "the gateway saw the header on the handshake, the probe and the invoke",
    seen,
    [
      `Bearer ${platformToken}`,
      `Bearer ${platformToken}`,
      `Bearer ${platformToken}`,
    ],
  );
  show("target", worker.target);
  checkEqual(
    "the record: the executor's origin, the http-stream binding",
    [worker.target.endpoint, worker.target.remote?.binding],
    [new URL(url).origin, "http-stream"],
  );

  step("2. The provider takes its own url: the target refuses a second");
  const twice = thrown(() =>
    jobs.remoteWorker("media", { provider, url, secret }),
  );
  show("refused", twice?.message);
  check(
    "a ConfigError: a url or a provider that locates, not both",
    twice instanceof ConfigError && twice.message.includes("not both"),
    twice,
  );

  step("3. The configs it refuses");
  const refusals: [string, () => unknown, string][] = [
    [
      "http: to a host that is not loopback",
      () => httpsExecute({ url: "http://media.example.com/jobs" }),
      "must be https: unless it is a loopback address",
    ],
    [
      "credentials in the URL",
      () => httpsExecute({ url: "https://user:pass@media.example.com/jobs" }),
      "must not carry credentials",
    ],
    [
      "a header the worker writes itself",
      () =>
        httpsExecute({
          url: "https://media.example.com/jobs",
          headers: { "content-type": "text/plain" },
        }),
      "cannot set content-type",
    ],
    [
      "an unknown key",
      () =>
        httpsExecute({
          url: "https://media.example.com/jobs",
          timeoutMs: 5,
        } as unknown as Parameters<typeof httpsExecute>[0]),
      "does not take timeoutMs",
    ],
  ];
  for (const [label, call, message] of refusals) {
    const error = thrown(call);
    show(label, error?.message);
    check(
      `${label}: a ConfigError saying so`,
      error instanceof ConfigError && error.message.includes(message),
      error,
    );
  }

  step("4. The fragment is dropped, and describe() is secret-free");
  const described = httpsExecute({
    url: "https://media.example.com/jobs#ignored",
    headers: { authorization: "Bearer platform-token-not-a-real-one" },
  });
  checkEqual(
    "the URL without its fragment",
    described.config.url,
    "https://media.example.com/jobs",
  );
  checkEqual("scheme and host, never a header", described.describe(), {
    scheme: "https",
    host: "media.example.com",
  });

  step("5. A token the platform no longer accepts fails no job");
  accepted = "rotated-token-not-a-real-one"; // rotated without telling the worker
  const waiting = await queue.add("resize", { width: 64 }, { attempts: 1 });
  await waitFor("the breaker's alert", () => alerts.length > 0, {
    timeout: 30_000,
  });
  show("alert", alerts[0]);
  check(
    "the alert names the gateway, not the worker's signature",
    alerts[0]?.includes(
      "something in front of it refused the request (401)",
    ) === true && !alerts[0].includes("refused the worker's signature"),
    alerts[0],
  );
  const held = (await queue.getJob(waiting.id))!;
  checkEqual(
    "still active, on its first attempt, not failed",
    [held.state, held.attemptsMade, held.failedReason],
    ["active", 1, null],
  );
  accepted = platformToken; // the platform takes the worker's token again
  const resumed = await settled(waiting.id, "completed");
  checkEqual("it completed on its first attempt", resumed.attemptsMade, 1);
  checkEqual("one alert for the whole outage", alerts.length, 1);

  step("6. GET /providers lists it as an execute provider");
  const api = createJobsApi({
    jobs,
    basePath: "/jobs-api",
    authorize: () => true,
    // The provider routes are opt-in: the defaults plus providers.read.
    actions: JOBS_API_ACTIONS.filter(
      (action) =>
        !JOBS_API_OPT_IN_ACTIONS.has(action) || action === "providers.read",
    ),
  });
  const adapter = new BunHttpAdapter(0);
  adapter.use(api.basePath, api.router);
  const listed = await adapter.fetch("/jobs-api/providers");
  const body = (await listed.json()) as {
    api: { execute: string };
    providers: { provider: { name: string }; facets: string[] }[];
  };
  const entry = body.providers.find(
    (item) => item.provider.name === "@bunnery/jobs:https",
  );
  show("listed", entry);
  checkEqual(
    "facets: execute, and the API's execute version",
    [entry?.facets, body.api.execute],
    [["execute"], "0.2"],
  );
  await api.close();
} finally {
  await worker.close();
  await jobs.purge();
  await jobs.close();
  await server.stop(true);
}

summary();
process.exit(process.exitCode ?? 0);
