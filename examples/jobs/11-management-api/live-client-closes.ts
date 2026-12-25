/**
 * What the live-events client does with each way the server closes it.
 *
 * ```bash
 * bun 11-management-api/live-client-closes.ts
 * ```
 *
 * `connectJobsLive()` reads the close code, and `snapshot().reason` says
 * which it was, so a program can tell a restart from its own mistake:
 *
 * | Close | `reason` | What the client does |
 * |---|---|---|
 * | `1001`, the API is closing | `going-away` | reconnects, and resumes |
 * | `1009`, a frame over `maxMessageBytes` | `policy` | reconnects up to `maxPolicyRetries` times, then stops as `refused` |
 * | `1008`, the rate limit broken twice | `policy` | the same |
 * | `4008`, too slow to read its events | `slow-consumer` | reconnects, and resumes |
 * | `4401`, no longer authorized | `unauthorized` | stops as `refused` at once, and calls `onAuthFailure(401)` |
 *
 * The first three come from a real API here. The API closes `4008` only when
 * a client falls behind for `slowConsumerTimeoutMs`, which one machine does
 * not easily show, and sends no `4401` itself (a gateway in front may); a
 * small stand-in server sends those two.
 */
import type { JobsLive, JobsLiveSnapshot } from "@bunnery/jobs/api/contract";
import type { JobsApiConfig } from "@bunnery/jobs";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import {
  connectJobsLive,
  JOBS_API_WS_CLOSE,
  jobsLiveChannels,
} from "@bunnery/jobs/api/contract";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("The live-events client: each close");

/** Everything to stop at the end. */
const cleanups: (() => Promise<void> | void)[] = [];

/** Serves an API with these socket options, and returns its socket's address. */
async function serve(
  websocket: Exclude<JobsApiConfig["websocket"], false | undefined> = {},
) {
  const jobs = new BunJobs({
    namespace: "live-client-closes",
    publishEvents: true,
  });
  const api = createJobsApi({
    jobs,
    basePath: "/admin/jobs",
    authorize: () => true,
    websocket: { heartbeatMs: 200, ...websocket },
  });
  const adapter = new BunHttpAdapter(0);
  adapter.use(api.basePath, api.router);
  api.websocket!.attach(adapter);
  const server = await adapter.listen(0);
  cleanups.push(async () => {
    await api.close();
    await adapter.close();
    await jobs.close();
  });
  return { api, url: `ws://127.0.0.1:${server.port}${api.websocket!.path}` };
}

/** Waits until `live`'s snapshot passes `test`, and returns it. */
async function until(
  live: JobsLive,
  label: string,
  test: (snapshot: JobsLiveSnapshot) => boolean,
): Promise<JobsLiveSnapshot> {
  await waitFor(label, () => test(live.snapshot()));
  return live.snapshot();
}

/** A client that is stopped at the end. */
function connect(options: Parameters<typeof connectJobsLive>[0]): JobsLive {
  const live = connectJobsLive(options);
  cleanups.push(() => live.close());
  return live;
}

try {
  /* ---------------------------------------------------------------- */
  step("1001: the API closes, and the client reconnects");

  {
    const { api, url } = await serve();
    const live = connect({ url, reconnect: { initialMs: 50, maxMs: 100 } });
    await until(live, "live", (s) => s.state === "live");
    await api.close();
    const after = await until(live, "the close", (s) => s.lastClose !== null);
    show("snapshot", after);
    checkEqual(
      "the close code",
      after.lastClose?.code,
      JOBS_API_WS_CLOSE.GOING_AWAY,
    );
    checkEqual("the reason", after.reason, "going-away");
    check(
      "it is reconnecting, not stopped",
      after.state === "reconnecting",
      after.state,
    );
    live.close();

    // A script that should end instead says `reconnect: false`.
    const again = await serve();
    const once = connect({ url: again.url, reconnect: false });
    await until(once, "live", (s) => s.state === "live");
    await again.api.close();
    const closed = await until(once, "closed", (s) => s.state === "closed");
    checkEqual(
      "with reconnect: false it stops, with the reason",
      closed.reason,
      "going-away",
    );
  }

  /* ---------------------------------------------------------------- */
  step("1009: a frame over the server's maxMessageBytes");

  {
    const { url } = await serve({ maxMessageBytes: 256 });
    // `maxPolicyRetries: 0` stops at the first policy close; the default, 3,
    // tries again three times first.
    const live = connect({ url, maxPolicyRetries: 0 });
    await until(live, "live", (s) => s.state === "live");
    // Forty channels in one subscribe frame are well over 256 bytes.
    live.subscribe(
      Array.from({ length: 40 }, (_, i) =>
        jobsLiveChannels.queue(`queue-${i}`),
      ),
    );
    const refused = await until(live, "refused", (s) => s.state === "refused");
    show("snapshot", refused);
    checkEqual(
      "the close code",
      refused.lastClose?.code,
      JOBS_API_WS_CLOSE.TOO_BIG,
    );
    checkEqual("the reason", refused.reason, "policy");
  }

  /* ---------------------------------------------------------------- */
  step("1008: a client sending faster than the server's messagesPerSecond");

  {
    const { url } = await serve({ messagesPerSecond: 1 });
    // The client keeps under its own `messagesPerSecond`, 10 by default,
    // which is under the server's default of 20. This one is set above a
    // server that allows only 1, to break it.
    const live = connect({ url, messagesPerSecond: 200, maxPolicyRetries: 0 });
    await until(live, "live", (s) => s.state === "live");
    for (let i = 0; i < 30 && live.snapshot().state === "live"; i++) {
      live.subscribe([jobsLiveChannels.queue(`queue-${i}`)]);
      await Bun.sleep(5);
    }
    const refused = await until(live, "refused", (s) => s.state === "refused");
    checkEqual(
      "the close code",
      refused.lastClose?.code,
      JOBS_API_WS_CLOSE.POLICY,
    );
    checkEqual("the reason", refused.reason, "policy");
  }

  /* ---------------------------------------------------------------- */
  step("4008 and 4401, from a stand-in server");

  {
    let closeWith = 0;
    let connections = 0;
    const standIn = Bun.serve({
      port: 0,
      fetch: (req, server) =>
        server.upgrade(req, {
          headers: { "sec-websocket-protocol": "bun-jobs.v1" },
        })
          ? undefined
          : new Response("upgrade only", { status: 426 }),
      websocket: {
        open(ws) {
          connections++;
          ws.send(
            JSON.stringify({
              type: "hello",
              protocol: 1,
              sessionId: `stand-in-${connections}`,
              epoch: "stand-in",
              seq: 0,
              mode: "both",
              heartbeatMs: 25_000,
              maxSubscriptions: 50,
              events: "local",
            }),
          );
          if (closeWith !== 0) {
            const code = closeWith;
            closeWith = 0;
            setTimeout(() => ws.close(code, "stand-in"), 20);
          }
        },
        message() {},
      },
    });
    cleanups.push(() => void standIn.stop(true));
    const url = `ws://127.0.0.1:${standIn.port}/admin/jobs/ws`;

    closeWith = JOBS_API_WS_CLOSE.SLOW_CONSUMER;
    const slow = connect({ url, reconnect: { initialMs: 50, maxMs: 100 } });
    const lagged = await until(slow, "the 4008", (s) => s.lastClose !== null);
    checkEqual("4008's reason", lagged.reason, "slow-consumer");
    await until(slow, "live again", (s) => s.state === "live");
    checkEqual("it connected again", connections, 2);
    slow.close();

    closeWith = JOBS_API_WS_CLOSE.UNAUTHORIZED;
    const told: number[] = [];
    const expired = connect({
      url,
      reconnect: { initialMs: 50, maxMs: 100 },
      onAuthFailure: (status) => void told.push(status),
    });
    const refused = await until(
      expired,
      "refused",
      (s) => s.state === "refused",
    );
    show("snapshot", refused);
    checkEqual("4401's reason", refused.reason, "unauthorized");
    checkEqual("onAuthFailure was told", told, [401]);
    await Bun.sleep(200);
    checkEqual("and it did not connect again", connections, 3);
  }
} finally {
  for (const cleanup of cleanups.reverse()) await cleanup();
}

summary();
