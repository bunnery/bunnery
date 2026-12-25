/**
 * Every option of the live-events client, `connectJobsLive()` of
 * `@bunnery/jobs/api/contract`, and what each one changes.
 *
 * ```bash
 * bun 10-options/live-client-options.ts
 * ```
 *
 * | Option | Default | Shown here |
 * |---|---|---|
 * | `url` | (required) | a string, and a function asked at every attempt |
 * | `reconnect` | `{ initialMs: 500, maxMs: 30000, stableAfterMs: 60000 }` | `false`, and shorter delays |
 * | `maxRefusedRetries` | `2` | attempts after an upgrade the server refused |
 * | `maxPolicyRetries` | `3` | reconnects after a `1009` before it stops |
 * | `heartbeatMs`, `heartbeatSlackMs` | `25000`, `5000` | a server that stops sending heartbeats |
 * | `pingIntervalMs` | `25000` | a server with heartbeats off: the client pings |
 * | `messagesPerSecond` | `10` | kept under the server's own limit |
 * | `createSocket` | `new WebSocket(url, protocols)` | a socket that sends a header, and one that records |
 * | `onAuthFailure` | nothing | told of a channel refused with `403` |
 *
 * `encryptor` and `sealedPath` are in the encryption examples
 * (`examples/encryption/08-jobs-live/`). A wrong option is a `TypeError`
 * naming it, thrown by `connectJobsLive()` itself (the last step).
 */
import type {
  JobsLive,
  JobsLiveOptions,
  JobsLiveSnapshot,
  JobsLiveSocket,
} from "@bunnery/jobs/api/contract";
import type { JobsApiAuthorize, JobsApiConfig } from "@bunnery/jobs";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import {
  connectJobsLive,
  JOBS_API_WS_CLOSE,
  jobsLiveChannels,
} from "@bunnery/jobs/api/contract";
import { check, checkEqual, summary } from "../shared/check";
import { step, title, waitFor } from "../shared/console";

title("Options: the live-events client");

/** Everything to stop at the end. */
const cleanups: (() => Promise<void> | void)[] = [];

/** Serves an API with this `authorize` and these socket options; returns its socket's address. */
async function serve(
  authorize: JobsApiAuthorize = () => true,
  websocket: Exclude<JobsApiConfig["websocket"], true | undefined> = {},
) {
  const jobs = new BunJobs({
    namespace: "live-client-options",
    publishEvents: true,
  });
  const api = createJobsApi({
    jobs,
    basePath: "/admin/jobs",
    authorize,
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

/** A client that is stopped at the end. */
function connect(options: JobsLiveOptions): JobsLive {
  const live = connectJobsLive(options);
  cleanups.push(() => live.close());
  return live;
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

/** A `createSocket` that records each frame the client sends, and each one it gets. */
function recording(
  sent: string[],
  received: string[] = [],
): NonNullable<JobsLiveOptions["createSocket"]> {
  return (url, protocols) => {
    const socket = new WebSocket(url, [...protocols]);
    socket.addEventListener("message", (event) => {
      received.push(String(event.data));
    });
    const send = socket.send.bind(socket);
    return Object.assign(socket, {
      send: (data: string) => {
        sent.push(data);
        send(data);
      },
    }) as JobsLiveSocket;
  };
}

try {
  /* ---------------------------------------------------------------- */
  step("url: a function is asked at every attempt");

  {
    const { api, url } = await serve();
    let asked = 0;
    const live = connect({
      url: () => {
        asked++;
        return url;
      },
      reconnect: { initialMs: 50, maxMs: 100 },
    });
    await until(live, "live", (s) => s.state === "live");
    // The API closing (1001) makes the client connect again, and it asks
    // for the address again first.
    await api.close();
    await until(live, "a second attempt", () => asked >= 2);
    check("it asked for the address again", asked >= 2, asked);
  }

  /* ---------------------------------------------------------------- */
  step("reconnect: false ends at the first close");

  {
    const { api, url } = await serve();
    const live = connect({ url, reconnect: false });
    await until(live, "live", (s) => s.state === "live");
    await api.close();
    const closed = await until(live, "closed", (s) => s.state === "closed");
    checkEqual("closed, with the close's reason", closed.reason, "going-away");
    // `open()` connects again, after `close()` or a refusal alike.
  }

  /* ---------------------------------------------------------------- */
  step("maxRefusedRetries: an upgrade the server refuses");

  for (const retries of [0, 2]) {
    let upgrades = 0;
    const { url } = await serve((_req, context) => {
      if (context.action === "events.connect") upgrades++;
      return context.action !== "events.connect";
    });
    const live = connect({
      url,
      maxRefusedRetries: retries,
      reconnect: { initialMs: 20, maxMs: 40 },
    });
    const refused = await until(live, "refused", (s) => s.state === "refused");
    checkEqual(`with ${retries}, the reason`, refused.reason, "refused");
    checkEqual(
      `with ${retries}, the upgrades asked for`,
      upgrades,
      retries + 1,
    );
  }

  /* ---------------------------------------------------------------- */
  step("maxPolicyRetries: reconnects after a policy close, then stops");

  {
    const { url } = await serve(undefined, { maxMessageBytes: 256 });
    const sent: string[] = [];
    const live = connect({
      url,
      maxPolicyRetries: 1,
      reconnect: { initialMs: 20, maxMs: 40 },
      createSocket: recording(sent),
    });
    await until(live, "live", (s) => s.state === "live");
    live.subscribe(
      Array.from({ length: 40 }, (_, i) =>
        jobsLiveChannels.queue(`queue-${i}`),
      ),
    );
    const refused = await until(live, "refused", (s) => s.state === "refused");
    checkEqual("its reason", refused.reason, "policy");
    checkEqual(
      "its last close",
      refused.lastClose?.code,
      JOBS_API_WS_CLOSE.TOO_BIG,
    );
    checkEqual(
      "the too-big subscribe was sent twice: the first time, and once more",
      sent.filter((frame) => frame.includes('"op":"subscribe"')).length,
      2,
    );
  }

  /* ---------------------------------------------------------------- */
  step("heartbeatMs and heartbeatSlackMs: a server gone quiet");

  {
    // The server's `hello` says its heartbeat (100 ms here), and the
    // client counts the connection lost after two of them plus the slack.
    let connections = 0;
    const quiet = Bun.serve({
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
              sessionId: `quiet-${connections}`,
              epoch: "quiet",
              seq: 0,
              mode: "both",
              heartbeatMs: 100,
              maxSubscriptions: 50,
              events: "local",
            }),
          );
          // …and then sends nothing at all.
        },
        message() {},
      },
    });
    cleanups.push(() => void quiet.stop(true));
    const live = connect({
      url: `ws://127.0.0.1:${quiet.port}/admin/jobs/ws`,
      heartbeatSlackMs: 50,
      reconnect: { initialMs: 50, maxMs: 100 },
    });
    await until(live, "live", (s) => s.state === "live");
    const lost = await until(
      live,
      "lost",
      (s) => s.reason === "heartbeat-lost",
    );
    checkEqual("it noticed, and reconnects", lost.state, "reconnecting");
    await until(live, "a second connection", () => connections >= 2);
    live.close();
  }

  /* ---------------------------------------------------------------- */
  step("pingIntervalMs: with the server's heartbeats off, the client pings");

  {
    const { url } = await serve(undefined, { heartbeatMs: 0 });
    const sent: string[] = [];
    const live = connect({
      url,
      pingIntervalMs: 100,
      createSocket: recording(sent),
    });
    await until(live, "live", (s) => s.state === "live");
    await waitFor("a ping", () =>
      sent.some((frame) => frame.includes('"op":"ping"')),
    );
    // The server's pong keeps it live.
    await Bun.sleep(300);
    checkEqual("still live, on the pings", live.snapshot().state, "live");
  }

  /* ---------------------------------------------------------------- */
  step("messagesPerSecond: under the server's own limit");

  {
    // The server allows 3 frames a second (and a burst of twice that). A
    // client lowered under it, to 2, paces its ten subscribe frames over a
    // few seconds, and the server never has to tell it to slow down. Keep
    // the client's rate under the server's, not equal to it: at the same
    // rate, the network's jitter alone can make a frame arrive early. A client
    // above the limit gets a RATE_LIMITED error, holds back for a while,
    // and on a second breach is closed 1008 (`live-client-closes.ts`).
    const { url } = await serve(undefined, { messagesPerSecond: 3 });
    const sent: string[] = [];
    const received: string[] = [];
    const live = connect({
      url,
      messagesPerSecond: 2,
      createSocket: recording(sent, received),
    });
    await until(live, "live", (s) => s.state === "live");
    for (let i = 0; i < 10; i++) {
      live.subscribe([jobsLiveChannels.queue(`paced-${i}`)]);
      await Bun.sleep(5);
    }
    await waitFor(
      "every subscribe to be sent",
      () =>
        sent.filter((frame) => frame.includes('"op":"subscribe"')).length >= 10,
    );
    await Bun.sleep(200);
    checkEqual(
      "the server never said RATE_LIMITED",
      received.filter((frame) => frame.includes("RATE_LIMITED")).length,
      0,
    );
    checkEqual("nor closed it", live.snapshot().lastClose, null);
    checkEqual("it is live", live.snapshot().state, "live");
  }

  /* ---------------------------------------------------------------- */
  step("createSocket: a header the server's authorize reads");

  {
    const { url } = await serve(
      (req, context) =>
        context.action !== "events.connect" ||
        req.getHeader("authorization") ===
          "Bearer demo-token-not-a-real-secret",
    );
    const live = connect({
      url,
      // Bun's WebSocket takes headers; a browser's cannot, and uses a cookie.
      createSocket: (address, protocols) =>
        new WebSocket(address, {
          protocols: [...protocols],
          headers: { authorization: "Bearer demo-token-not-a-real-secret" },
        }),
    });
    checkEqual(
      "let in with the token",
      (await until(live, "live", (s) => s.state === "live")).state,
      "live",
    );
    const without = connect({ url, maxRefusedRetries: 0 });
    checkEqual(
      "refused without it",
      (await until(without, "refused", (s) => s.state === "refused")).reason,
      "refused",
    );
  }

  /* ---------------------------------------------------------------- */
  step("onAuthFailure: told of a channel refused with 403");

  {
    const { url } = await serve((_req, context) => context.queue !== "payroll");
    const told: number[] = [];
    const live = connect({
      url,
      onAuthFailure: (status) => void told.push(status),
    });
    live.subscribe([jobsLiveChannels.queue("payroll")]);
    await waitFor("the refusal", () => told.length > 0);
    checkEqual("told 403", told, [403]);
    checkEqual("and the connection goes on", live.snapshot().state, "live");
  }

  /* ---------------------------------------------------------------- */
  step("A wrong option is a TypeError, at once");

  for (const [label, options] of [
    ["a url that is a number", { url: 5 }],
    [
      "a negative maxRefusedRetries",
      { url: "ws://127.0.0.1/ws", maxRefusedRetries: -1 },
    ],
    [
      "sealedPath with no encryptor",
      { url: "ws://127.0.0.1/ws", sealedPath: "/ws" },
    ],
  ] as const) {
    let message = "";
    try {
      connectJobsLive(options as unknown as JobsLiveOptions);
    } catch (error) {
      message = error instanceof TypeError ? error.message : String(error);
    }
    check(
      `${label}: ${message}`,
      message.startsWith("connectJobsLive: "),
      message,
    );
  }
} finally {
  for (const cleanup of cleanups.reverse()) await cleanup();
}

summary();
