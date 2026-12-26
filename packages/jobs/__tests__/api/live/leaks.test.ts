/**
 * What an encrypted live connection carries never shows outside it: a
 * marker in a job's error reaches the client's handler, and appears nowhere
 * on the wire, in the snapshot (its `detail`, `reason` and `lastClose`), in
 * an error thrown by the client or in the server's log, even when the
 * connection breaks on that very message. The control is the same run in
 * plain text, where the proxy must see the marker.
 */
import type { EventWire, JobsLive } from "../../../lib/api/contract";
import { BunHttpAdapter, createTestLogger, noopLogger } from "@bunnery/common";
import { createEncryptor } from "@bunnery/encryption";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";
import { proxyTo } from "../../../../encryption/__tests__/channelHelpers";
import { connectJobsLive, jobsLiveChannels } from "../../../lib/api/contract";
import { createJobsApi } from "../../../lib/api/createJobsApi";
import { BunJobs, MemoryDriver } from "../../../lib/index";
import { testNamespace, waitFor, UNDER_LOAD_TIMEOUT } from "../../helpers";

setDefaultTimeout(UNDER_LOAD_TIMEOUT);

const KEYS = generateEncryptionKeys({ id: "jobs-live-leaks" });

/** The value that must stay inside the connection. */
const MARKER = "marker-live-leak-0b9d";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

// In production mode, where @bunnery/common logs what it logs in production.
const nodeEnv = process.env.NODE_ENV;
beforeAll(() => {
  process.env.NODE_ENV = "production";
});
afterAll(() => {
  process.env.NODE_ENV = nodeEnv;
});

/** One run: a job fails with the marker, and the client tails its queue. */
async function run(encrypted: boolean, breakOnFailure: boolean) {
  const jobs = new BunJobs({
    namespace: testNamespace("liveleak"),
    driver: new MemoryDriver(),
    logger: noopLogger,
    publishEvents: true,
  });
  cleanups.push(() => jobs.close());
  const { logger, events: logged } = createTestLogger();
  const api = createJobsApi({
    jobs,
    basePath: "/admin/jobs",
    authorize: () => true,
    logger,
    ...(encrypted
      ? {
          websocket: {
            encryption: {
              decryptor: createDecryptor({ keys: KEYS.privateKey }),
            },
          },
        }
      : {}),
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
  let armed = false;
  proxy.change = (message) => {
    // The first frame to the client after the job fails is changed: the
    // connection breaks on the message that carries the marker.
    if (!armed || message.to !== "client" || typeof message.data === "string")
      return [message.data];
    armed = false;
    const changed = message.data.slice();
    changed[changed.length - 1] ^= 1;
    return [changed];
  };

  const thrown: unknown[] = [];
  const client: JobsLive = connectJobsLive({
    url: `ws://127.0.0.1:${proxy.port}/admin/jobs/ws`,
    reconnect: { initialMs: 5, maxMs: 20 },
    ...(encrypted
      ? { encryptor: createEncryptor({ publicKeys: KEYS.publicKey }) }
      : {}),
  });
  cleanups.push(() => client.close());
  const received: EventWire[] = [];
  client.subscribe([jobsLiveChannels.queue("mail")], {
    events: ["failed", "dead"],
    onEvent: (event) => received.push(event),
  });
  await waitFor(() => client.snapshot().state === "live");
  await Bun.sleep(50);
  const snapshots: string[] = [];
  client.onChange((snapshot) => snapshots.push(JSON.stringify(snapshot)));

  const worker = jobs.worker("mail", async () => {
    throw new Error(MARKER);
  });
  cleanups.push(() => worker.close({ force: true }));
  void worker.run();
  armed = breakOnFailure && encrypted;
  try {
    await jobs.queue("mail").add("send", {});
  } catch (error) {
    thrown.push(error);
  }
  await waitFor(() =>
    breakOnFailure && encrypted
      ? client.snapshot().lastClose?.code === 4700
      : received.length > 0,
  );
  return {
    wire: proxy.wire
      .map(({ data }) =>
        typeof data === "string" ? data : new TextDecoder().decode(data),
      )
      .join("\n"),
    received,
    snapshot: JSON.stringify(client.snapshot()),
    snapshots,
    thrown,
    log: JSON.stringify(logged),
  };
}

describe("an encrypted live connection", () => {
  it("delivers the marker to the handler and shows it nowhere else", async () => {
    const seen = await run(true, false);
    expect(JSON.stringify(seen.received)).toContain(MARKER);
    expect(seen.wire).not.toContain(MARKER);
    expect(seen.snapshot).not.toContain(MARKER);
    expect(seen.snapshots.join("\n")).not.toContain(MARKER);
    expect(seen.thrown).toEqual([]);
    expect(seen.log).not.toContain(MARKER);
  });

  it("says nothing of the message it broke on", async () => {
    const seen = await run(true, true);
    expect(seen.snapshot).toContain('"reason":"ENCRYPTION_FAILED"');
    expect(seen.wire).not.toContain(MARKER);
    expect(seen.snapshots.join("\n")).not.toContain(MARKER);
    expect(seen.log).not.toContain(MARKER);
  });

  it("negative control: in plain text the proxy sees the marker", async () => {
    const seen = await run(false, false);
    expect(JSON.stringify(seen.received)).toContain(MARKER);
    expect(seen.wire).toContain(MARKER);
  });
});
