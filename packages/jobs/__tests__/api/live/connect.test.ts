/**
 * `connectJobsLive()` against a real `createJobsApi()` on port 0: plain and
 * encrypted, through a proxy that records every message on the wire and can
 * change it. Each refusal and close the client turns into a `reason` is
 * reached from the outside, as an app's own suite would reach it.
 */
import type { JobsApiConfig } from "../../../lib/api/config";
import type {
  EventWire,
  JobsApiGapMessage,
  JobsLive,
  JobsLiveOptions,
  JobsLiveSnapshot,
} from "../../../lib/api/contract";
import type { ChannelDecryptor } from "@bunnery/common";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { createEncryptor } from "@bunnery/encryption";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { proxyTo } from "../../../../encryption/__tests__/channelHelpers";
import { withoutMlKem } from "../../../../encryption/__tests__/helpers";
import {
  connectJobsLive,
  JOBS_API_WS_CLOSE,
  JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
  JOBS_API_WS_SUBPROTOCOL,
  jobsLiveChannels,
  jobsLiveUrl,
} from "../../../lib/api/contract";
import { createJobsApi } from "../../../lib/api/createJobsApi";
import { BunJobs, MemoryDriver } from "../../../lib/index";
import { testNamespace, waitFor, UNDER_LOAD_TIMEOUT } from "../../helpers";

setDefaultTimeout(UNDER_LOAD_TIMEOUT);

const KEYS = generateEncryptionKeys({ id: "jobs-live" });
const decryptor = createDecryptor({ keys: KEYS.privateKey });

/** A queue whose name must never be seen on the wire of an encrypted socket. */
const MARKER = "marker-live-5c1e";

/** Fast reconnects, so a test waits milliseconds, not seconds. */
const FAST = { initialMs: 5, maxMs: 20 } as const;

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** An API on a listening adapter, its socket attached, with a recording proxy in front. */
async function served(overrides: Partial<JobsApiConfig> = {}) {
  const jobs = new BunJobs({
    namespace: testNamespace("live"),
    driver: new MemoryDriver(),
    logger: noopLogger,
    publishEvents: true,
  });
  cleanups.push(() => jobs.close());
  const api = createJobsApi({
    jobs,
    basePath: "/admin/jobs",
    authorize: () => true,
    logger: noopLogger,
    ...overrides,
  });
  const adapter = new BunHttpAdapter(0, { logger: noopLogger });
  api.websocket!.attach(adapter);
  adapter.use(api.basePath, api.router);
  const server = await adapter.listen(0);
  cleanups.push(async () => {
    await api.close();
    await adapter.close();
  });
  const proxy = proxyTo(server.port!);
  cleanups.push(() => proxy.stop());
  return {
    jobs,
    api,
    port: server.port!,
    proxy,
    /** The socket's URL, straight or through the proxy. */
    url: (port = proxy.port, path = "/admin/jobs/ws") =>
      `ws://127.0.0.1:${port}${path}`,
  };
}

/** Connects, closing at the end of the test. */
function live(options: JobsLiveOptions): JobsLive {
  const client = connectJobsLive({ reconnect: FAST, ...options });
  cleanups.push(() => client.close());
  return client;
}

/** Waits for a snapshot that matches. */
async function until(
  client: JobsLive,
  check: (snapshot: JobsLiveSnapshot) => boolean,
  what: string,
): Promise<JobsLiveSnapshot> {
  await waitFor(() => check(client.snapshot()), {
    timeout: 8000,
    message: () =>
      `${what}; the snapshot is ${JSON.stringify(client.snapshot())}`,
  });
  return client.snapshot();
}

/** Every message on the wire, as text. */
function wireText(wire: readonly { data: string | Uint8Array }[]): string {
  return wire
    .map(({ data }) =>
      typeof data === "string" ? data : new TextDecoder().decode(data),
    )
    .join("\n");
}

/** Subscribes, waits until the server holds it, and records what arrives. */
async function tail(
  client: JobsLive,
  channels: string[],
  events?: ("added" | "completed" | "failed")[],
) {
  const seen: EventWire[] = [];
  const gaps: JobsApiGapMessage[] = [];
  const subscription = client.subscribe(channels, {
    ...(events ? { events } : {}),
    onEvent: (event) => seen.push(event),
    onGap: (gap) => gaps.push(gap),
  });
  await subscription.ready;
  return { seen, gaps, subscription };
}

describe("connectJobsLive, plain", () => {
  it("subscribes, filters, delivers each event once, and unsubscribes", async () => {
    const h = await served();
    const client = live({ url: h.url(h.port) });
    const { seen, subscription } = await tail(
      client,
      [jobsLiveChannels.queue("emails")],
      ["added"],
    );
    // A second hold on the same channel shares the server subscription.
    const all: EventWire[] = [];
    const second = client.subscribe([jobsLiveChannels.queues], {
      onEvent: (event) => all.push(event),
    });
    await second.ready;
    await h.jobs.queue("emails").add("send", { to: "a" });
    await waitFor(() => seen.length === 1 && all.length >= 1);
    expect(seen[0]).toMatchObject({ type: "added", target: "emails" });
    expect(client.sessionId).toEqual(expect.any(String));
    subscription.unsubscribe();
    second.unsubscribe();
    await Bun.sleep(50);
    await h.jobs.queue("emails").add("send", { to: "b" });
    await Bun.sleep(100);
    expect(seen).toHaveLength(1);
    client.close();
    expect(client.snapshot()).toMatchObject({
      state: "closed",
      reason: "closed",
    });
  });

  it("yields events in a for await loop until close() ends it", async () => {
    const h = await served();
    const client = live({ url: h.url(h.port) });
    await until(client, (s) => s.state === "live", "live");
    const items: string[] = [];
    const loop = (async () => {
      for await (const item of client.events(
        [jobsLiveChannels.queue("emails")],
        { events: ["added"] },
      ))
        items.push(item.kind === "event" ? (item.event.id ?? "") : "gap");
    })();
    // A loop has no subscription object: a second hold of the same channel
    // and filter shares the server's subscription, and is ready with it.
    const probe = client.subscribe([jobsLiveChannels.queue("emails")], {
      events: ["added"],
    });
    await probe.ready;
    probe.unsubscribe();
    await h.jobs.queue("emails").add("send", {}, { jobId: "one" });
    await h.jobs.queue("emails").add("send", {}, { jobId: "two" });
    await waitFor(() => items.length === 2);
    client.close();
    await loop;
    expect(items).toEqual(["one", "two"]);
  });

  it("resumes a restarted process from its saved position, and reports what it cannot", async () => {
    const h = await served({
      websocket: { replay: { size: 20, maxAgeMs: 60_000 } },
    });
    const emails = h.jobs.queue("emails");
    // The first run: it handles j1, saves its position and stops.
    const first = live({ url: h.url(h.port) });
    const { seen } = await tail(
      first,
      [jobsLiveChannels.queue("emails")],
      ["added"],
    );
    await emails.add("send", {}, { jobId: "j1" });
    await waitFor(() => seen.length === 1);
    const saved = first.position();
    expect(saved).toEqual({
      epoch: expect.any(String),
      seq: expect.any(Number),
    });
    first.close();

    /** A next run from `saved`: what it gets in its first moments. */
    const nextRun = async (url: string) => {
      const ids: string[] = [];
      const gaps: string[] = [];
      const next = live({ url, resumeFrom: saved! });
      const sub = next.subscribe([jobsLiveChannels.queue("emails")], {
        events: ["added"],
        onEvent: (event) => ids.push(event.id ?? ""),
        onGap: (gap) => gaps.push(gap.reason),
      });
      // The server replays what it holds, then acks: ready follows the replay.
      await sub.ready;
      next.close();
      return { ids, gaps };
    };

    // While it is down, two jobs: the server still holds them.
    await emails.add("send", {}, { jobId: "j2" });
    await emails.add("send", {}, { jobId: "j3" });
    expect(await nextRun(h.url(h.port))).toEqual({
      ids: ["j2", "j3"],
      gaps: [],
    });

    // Past the replay buffer of 20 events: a gap, never a silent loss.
    for (let index = 4; index <= 30; index++)
      await emails.add("send", {}, { jobId: `j${index}` });
    expect((await nextRun(h.url(h.port))).gaps).toEqual(["resume-expired"]);

    // Another server (a restart, another replica): a new epoch.
    const other = await served();
    expect((await nextRun(other.url(other.port))).gaps).toEqual([
      "epoch-changed",
    ]);
  });

  it("offers bun-jobs.v1 only, and goes through http: as ws:", async () => {
    const h = await served();
    const client = live({
      url: `http://127.0.0.1:${h.proxy.port}/admin/jobs/ws`,
    });
    await until(client, (s) => s.state === "live", "live");
    expect(h.proxy.wire.some(({ data }) => typeof data === "string")).toBe(
      true,
    );
    expect(JOBS_API_WS_SUBPROTOCOL).toBe("bun-jobs.v1");
  });

  it("builds its URL from /meta with jobsLiveUrl", async () => {
    const h = await served();
    const meta = (await (
      await fetch(`http://127.0.0.1:${h.port}/admin/jobs/meta`)
    ).json()) as { websocket: { path: string; port?: number | null } };
    const url = jobsLiveUrl(
      meta.websocket,
      `http://127.0.0.1:${h.port}/admin/jobs`,
    );
    expect(url).toBe(`ws://127.0.0.1:${h.port}/admin/jobs/ws`);
    const client = live({ url });
    await until(client, (s) => s.state === "live", "live");
  });

  it("is refused by an encrypted-only socket, and let in with allowPlain", async () => {
    const h = await served({ websocket: { encryption: { decryptor } } });
    const client = live({ url: h.url(h.port), maxRefusedRetries: 1 });
    expect(
      await until(client, (s) => s.state === "refused", "refused"),
    ).toMatchObject({ reason: "refused" });

    const open = await served({
      websocket: { encryption: { decryptor, allowPlain: true } },
    });
    const allowed = live({ url: open.url(open.port) });
    await until(allowed, (s) => s.state === "live", "live with allowPlain");
  });

  it("sends the headers createSocket adds, which authorize reads", async () => {
    const h = await served({
      authorize: (req) =>
        req.get("authorization") === "Bearer demo-token-not-a-real-secret",
    });
    const made: string[][] = [];
    const client = live({
      url: h.url(h.port),
      createSocket: (url, protocols) => {
        made.push(protocols);
        return new WebSocket(url, {
          protocols,
          headers: { authorization: "Bearer demo-token-not-a-real-secret" },
        });
      },
    });
    await until(client, (s) => s.state === "live", "live with the token");
    expect(made[0]).toEqual([JOBS_API_WS_SUBPROTOCOL]);
    // Control: without the header, the upgrade is refused.
    const without = live({ url: h.url(h.port), maxRefusedRetries: 0 });
    await until(without, (s) => s.state === "refused", "refused without it");
  });

  it("reconnects after the API closes (1001), as going-away", async () => {
    const h = await served();
    const client = live({ url: h.url(h.port) });
    await until(client, (s) => s.state === "live", "live");
    // The first close is the one to read: within the 5 ms backoff the client
    // tries again, the closed API answers that upgrade 404, and that 1006
    // replaces `lastClose` before a poll of the snapshot may see the 1001.
    // So every change is recorded, up to the one that says why it closed.
    const seen: JobsLiveSnapshot[] = [];
    cleanups.push(client.onChange((s) => seen.push(s)));
    await h.api.close();
    await waitFor(() => seen.some((s) => s.reason !== null), {
      timeout: 8000,
      message: () =>
        `a close; the snapshot is ${JSON.stringify(client.snapshot())}`,
    });
    const decided = seen.find((s) => s.reason !== null)!;
    expect(decided.lastClose?.code).toBe(JOBS_API_WS_CLOSE.GOING_AWAY);
    expect(decided.reason).toBe("going-away");
  });

  it("reports a restart's epoch-changed gap once the new server holds the subscription", async () => {
    // A new API instance follows the driver only from its first subscription,
    // and replays nothing of an older epoch: what it publishes before the
    // client's subscribe arrives is never sent. So the gap, which tells an app
    // to read the state again, must come after the subscription is held, or a
    // job that fails between the two is neither delivered nor covered.
    const jobs = new BunJobs({
      namespace: testNamespace("live-restart"),
      driver: new MemoryDriver(),
      logger: noopLogger,
      publishEvents: true,
    });
    cleanups.push(() => jobs.close());
    /** An API instance over `jobs`, listening on `port` (0 for a free one). */
    const start = async (port = 0) => {
      const api = createJobsApi({
        jobs,
        basePath: "/admin/jobs",
        authorize: () => true,
        logger: noopLogger,
      });
      const adapter = new BunHttpAdapter(port, { logger: noopLogger });
      api.websocket!.attach(adapter);
      adapter.use(api.basePath, api.router);
      const server = await adapter.listen(port);
      const stop = async () => {
        await api.close();
        await adapter.close();
      };
      cleanups.push(stop);
      return { port: server.port!, stop };
    };
    const first = await start();
    const proxy = proxyTo(first.port);
    cleanups.push(() => proxy.stop());
    const client = live({ url: `ws://127.0.0.1:${proxy.port}/admin/jobs/ws` });
    const { seen, gaps } = await tail(
      client,
      [jobsLiveChannels.queue("emails")],
      ["added"],
    );
    const emails = jobs.queue("emails");
    await emails.add("send", {}, { jobId: "before" });
    await waitFor(() => seen.length === 1);

    // The restarted API's subscribe is held at the proxy until released.
    const held: (() => void)[] = [];
    let holding = true;
    proxy.change = (message, _index, inject) => {
      if (
        holding &&
        message.to === "server" &&
        typeof message.data === "string" &&
        message.data.includes('"op":"subscribe"')
      ) {
        const { data } = message;
        held.push(() => inject({ to: "server", data }));
        return [];
      }
      return [message.data];
    };
    await first.stop();
    await start(first.port);
    await until(client, (s) => s.state === "live", "live on the new API");
    await waitFor(() => held.length > 0, {
      message: () => "the subscribe of the new connection",
    });
    expect(gaps).toEqual([]);

    // Published while the subscribe is on its way: this server never sends it.
    await emails.add("send", {}, { jobId: "between" });
    holding = false;
    for (const release of held.splice(0)) release();
    await waitFor(() => gaps.length === 1, {
      message: () => `the gap; got ${JSON.stringify(gaps)}`,
    });
    expect(gaps[0]).toMatchObject({ reason: "epoch-changed" });
    // The gap came after it, so an app reading the state then finds it.
    expect(await emails.getJob("between")).toBeDefined();
    await emails.add("send", {}, { jobId: "after" });
    await waitFor(() => seen.some((event) => event.id === "after"));
    expect(seen.map((event) => event.id)).toEqual(["before", "after"]);
  });

  it("ends at the first close with reconnect: false", async () => {
    const h = await served();
    const client = connectJobsLive({ url: h.url(h.port), reconnect: false });
    cleanups.push(() => client.close());
    await until(client, (s) => s.state === "live", "live");
    await h.api.close();
    expect(
      await until(client, (s) => s.state === "closed", "closed"),
    ).toMatchObject({ reason: "going-away" });
  });

  it("names a too-large frame (1009) and the rate limit (1008) as policy", async () => {
    const big = await served({ websocket: { maxMessageBytes: 256 } });
    const client = live({ url: big.url(big.port), maxPolicyRetries: 0 });
    await until(client, (s) => s.state === "live", "live");
    client.subscribe(
      Array.from({ length: 40 }, (_, i) => jobsLiveChannels.queue(`q${i}`)),
    );
    expect(
      await until(client, (s) => s.state === "refused", "refused"),
    ).toMatchObject({
      reason: "policy",
      lastClose: { code: JOBS_API_WS_CLOSE.TOO_BIG },
    });

    const slow = await served({ websocket: { messagesPerSecond: 1 } });
    const fast = live({
      url: slow.url(slow.port),
      messagesPerSecond: 200,
      maxPolicyRetries: 0,
    });
    await until(fast, (s) => s.state === "live", "live");
    const holds = [];
    for (let i = 0; i < 30; i++) {
      holds.push(fast.subscribe([jobsLiveChannels.queue(`r${i}`)]));
      await Bun.sleep(5);
    }
    expect(
      await until(fast, (s) => s.state === "refused", "refused"),
    ).toMatchObject({
      reason: "policy",
      lastClose: { code: JOBS_API_WS_CLOSE.POLICY },
    });
  });
});

describe("connectJobsLive, encrypted", () => {
  it("delivers the events with nothing readable on the wire, and never plain", async () => {
    const h = await served({ websocket: { encryption: { decryptor } } });
    const client = live({
      url: h.url(),
      encryptor: createEncryptor({ publicKeys: KEYS.publicKey }),
    });
    const { seen } = await tail(client, [jobsLiveChannels.queue(MARKER)]);
    await h.jobs.queue(MARKER).add("send", { to: "a" });
    await waitFor(() => seen.length > 0);
    expect(JSON.stringify(seen)).toContain(MARKER);
    expect(h.proxy.wire.length).toBeGreaterThan(3);
    // Every message both ways is binary, and none parses as JSON.
    expect(h.proxy.wire.every(({ data }) => typeof data !== "string")).toBe(
      true,
    );
    const text = wireText(h.proxy.wire);
    for (const plain of [MARKER, "subscribe", "hello"])
      expect(text).not.toContain(plain);
  });

  it("negative control: the plain twin through the same proxy shows everything", async () => {
    const h = await served();
    const client = live({ url: h.url() });
    const { seen } = await tail(client, [jobsLiveChannels.queue(MARKER)]);
    await h.jobs.queue(MARKER).add("send", { to: "a" });
    await waitFor(() => seen.length > 0);
    expect(wireText(h.proxy.wire)).toContain(MARKER);
  });

  it("offers only bun-jobs.v1.encrypted, even through createSocket", async () => {
    const h = await served({ websocket: { encryption: { decryptor } } });
    const made: string[][] = [];
    const client = live({
      url: h.url(),
      encryptor: createEncryptor({ publicKeys: KEYS.publicKey }),
      createSocket: (url, protocols) => {
        made.push(protocols);
        return new WebSocket(url, protocols);
      },
    });
    await until(client, (s) => s.state === "live", "live");
    expect(made).toEqual([[JOBS_API_WS_ENCRYPTED_SUBPROTOCOL]]);
  });

  it("is refused for another key, another audience, or without post-quantum", async () => {
    const h = await served({ websocket: { encryption: { decryptor } } });
    for (const [encryptor, reason] of [
      [
        createEncryptor({
          publicKeys: generateEncryptionKeys({ id: "other" }).publicKey,
        }),
        "UNKNOWN_KEY",
      ],
      [
        createEncryptor({ publicKeys: KEYS.publicKey, audience: "another" }),
        "DECRYPTION_FAILED",
      ],
    ] as const) {
      const client = live({ url: h.url(), encryptor });
      expect(
        await until(client, (s) => s.state === "refused", `refused ${reason}`),
      ).toMatchObject({
        reason: "encryption-refused",
        lastClose: { code: JOBS_API_WS_CLOSE.POLICY, reason },
      });
    }
    const strict = await served({
      websocket: {
        encryption: {
          decryptor: createDecryptor({
            keys: KEYS.privateKey,
            requirePostQuantum: true,
          }),
        },
      },
    });
    await withoutMlKem(async () => {
      const client = live({
        url: strict.url(),
        encryptor: createEncryptor({ publicKeys: KEYS.publicKey }),
      });
      expect(
        await until(client, (s) => s.state === "refused", "refused classic"),
      ).toMatchObject({
        reason: "encryption-refused",
        lastClose: { reason: "POST_QUANTUM_REQUIRED" },
      });
    });
  });

  it("reconnects with new keys after a changed message (4700), with a gap when nothing replays", async () => {
    const h = await served({
      websocket: { encryption: { decryptor }, replay: false },
    });
    let changeOne = false;
    h.proxy.change = (message) => {
      if (
        !changeOne ||
        message.to !== "client" ||
        typeof message.data === "string"
      )
        return [message.data];
      changeOne = false;
      const changed = message.data.slice();
      changed[changed.length - 1] ^= 1;
      return [changed];
    };
    const client = live({
      url: h.url(),
      encryptor: createEncryptor({ publicKeys: KEYS.publicKey }),
    });
    const { gaps } = await tail(client, [jobsLiveChannels.queue("mail")]);
    const connections = h.proxy.connections;
    changeOne = true;
    await h.jobs.queue("mail").add("send", { to: "a" });
    const broken = await until(
      client,
      (s) => s.lastClose?.code === JOBS_API_WS_CLOSE.ENCRYPTION_BROKEN,
      "a 4700",
    );
    expect(broken.lastClose?.reason).toBe("ENCRYPTION_FAILED");
    await until(client, (s) => s.state === "live", "live again");
    expect(h.proxy.connections).toBe(connections + 1);
    await waitFor(() => gaps.length > 0, {
      message: () => "no gap after the resume",
    });
    expect(gaps[0]?.reason).toBe("resume-expired");
  });

  it("names a server that cannot load its keys (1011) as encryption-unavailable", async () => {
    const failing: ChannelDecryptor = {
      "~channel": () => Promise.reject(new Error("key service down")),
    };
    const h = await served({
      websocket: { encryption: { decryptor: failing } },
    });
    const client = live({
      url: h.url(),
      encryptor: createEncryptor({ publicKeys: KEYS.publicKey }),
      maxRefusedRetries: 1,
    });
    expect(
      await until(client, (s) => s.state === "refused", "refused"),
    ).toMatchObject({
      reason: "encryption-unavailable",
      lastClose: {
        code: JOBS_API_WS_CLOSE.ENCRYPTION_UNAVAILABLE,
        reason: "ENCRYPTION_UNAVAILABLE",
      },
    });
  });

  it("needs nothing behind a proxy that rewrites the path, with the server's path set", async () => {
    const h = await served({
      basePath: "/jobs",
      websocket: { encryption: { decryptor, path: "/admin/jobs/ws" } },
    });
    h.proxy.rewrite = (target) => target.replace(/^\/admin\/jobs/, "/jobs");
    const client = live({
      url: h.url(),
      encryptor: createEncryptor({ publicKeys: KEYS.publicKey }),
    });
    await until(client, (s) => s.state === "live", "live behind the proxy");
  });

  it("seals sealedPath for a client past the proxy (control: without it, WRONG_ROUTE)", async () => {
    const h = await served({
      basePath: "/jobs",
      websocket: { encryption: { decryptor, path: "/admin/jobs/ws" } },
    });
    const encryptor = createEncryptor({ publicKeys: KEYS.publicKey });
    const past = live({
      url: h.url(h.port, "/jobs/ws"),
      encryptor,
      sealedPath: "/admin/jobs/ws",
    });
    await until(past, (s) => s.state === "live", "live past the proxy");
    const control = live({ url: h.url(h.port, "/jobs/ws"), encryptor });
    expect(
      await until(control, (s) => s.state === "refused", "refused"),
    ).toMatchObject({
      reason: "encryption-refused",
      lastClose: { reason: "WRONG_ROUTE" },
    });
  });

  it("is refused when createSocket offers other subprotocols than the sealed ones", async () => {
    const h = await served({
      websocket: { encryption: { decryptor, allowPlain: true } },
    });
    const client = live({
      url: h.url(),
      encryptor: createEncryptor({ publicKeys: KEYS.publicKey }),
      maxRefusedRetries: 0,
      // Wrong on purpose: the sealed subprotocol is not the one offered.
      createSocket: (url) => new WebSocket(url, [JOBS_API_WS_SUBPROTOCOL]),
    });
    const snapshot = await until(
      client,
      (s) => s.state === "refused" || s.state === "closed",
      "refused",
    );
    expect(snapshot.state).toBe("refused");
    // The server may answer in plain text; the client never sends any (Bun
    // 1.4.2's client sends nothing at all here, 1.5.0's its sealed hello).
    const sent = h.proxy.wire.filter(({ to }) => to === "server");
    expect(sent.every(({ data }) => typeof data !== "string")).toBe(true);
  });
});

describe("connectJobsLive's options", () => {
  it.each([
    [
      { url: "ftp://example.com/ws" },
      "the live-events URL must be ws:, wss:, http: or https:, not ftp:",
    ],
    [
      { url: "/admin/jobs/ws" },
      "url must be an absolute ws:, wss:, http: or https: URL",
    ],
    [{ url: 42 }, "url must be a string or a function"],
    [
      { url: "ws://h/ws", encryptor: {} },
      "encryptor must be what createEncryptor() of @bunnery/encryption returns",
    ],
    [
      {
        url: "ws://h/ws",
        encryptor: { "~channel": async () => () => ({}) },
        sealedPath: "ws",
      },
      'sealedPath must be a path starting with "/"',
    ],
    [
      { url: "ws://h/ws", sealedPath: "/ws" },
      "sealedPath needs an encryptor: a plain connection seals nothing",
    ],
    [
      { url: "ws://h/ws", createSocket: "x" },
      "createSocket must be a function",
    ],
    [
      { url: "ws://h/ws", reconnect: true },
      "reconnect must be false or an object",
    ],
    [
      { url: "ws://h/ws", reconnect: { initialMs: 0 } },
      "reconnect.initialMs must be a positive number",
    ],
    [
      { url: "ws://h/ws", maxRefusedRetries: 1.5 },
      "maxRefusedRetries must be a non-negative integer",
    ],
    [
      { url: "ws://h/ws", messagesPerSecond: 0 },
      "messagesPerSecond must be a positive number",
    ],
    [
      { url: "ws://h/ws", onAuthFailure: 1 },
      "onAuthFailure must be a function",
    ],
  ])("refuses %j before connecting", (options, message) => {
    let made = 0;
    expect(() =>
      connectJobsLive({
        createSocket: () => {
          made++;
          throw new Error("not reached");
        },
        ...(options as object),
      } as unknown as JobsLiveOptions),
    ).toThrow(new TypeError(`connectJobsLive: ${message}`));
    expect(made).toBe(0);
  });

  it("refuses channels that are not an array of names", () => {
    const client = connectJobsLive({
      url: "ws://127.0.0.1:1/ws",
      reconnect: false,
      createSocket: () => {
        throw new Error("no network in this test");
      },
    });
    expect(() => client.subscribe("queue/a" as never)).toThrow(
      new TypeError(
        "JobsLive.subscribe: channels must be an array of channel names",
      ),
    );
    expect(client.snapshot()).toMatchObject({
      state: "refused",
      reason: "no-websocket",
      detail:
        "The live-events socket could not be created: no network in this test",
    });
  });
});
