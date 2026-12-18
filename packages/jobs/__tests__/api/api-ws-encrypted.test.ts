/**
 * The live-events socket, encrypted (`websocket.encryption`): real
 * connections through @bunnery/encryption's channel half, a proxy between the
 * two sides that records every message on the wire and can change it, and the
 * refusals of what is not encrypted.
 */
import type { ChannelDecryptor } from "@bunnery/common";
import type { JobsApiConfig } from "../../lib/api/config";
import type { JobsApiServerMessage } from "../../lib/api/ws/protocol";
import { BunHttpAdapter, createTestLogger, noopLogger } from "@bunnery/common";
import { createEncryptor } from "@bunnery/encryption";
import { encryptedRoute } from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { proxyTo } from "../../../encryption/__tests__/channelHelpers";
import { createJobsApi } from "../../lib/api/createJobsApi";
import {
  JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
  JOBS_API_WS_SUBPROTOCOL,
} from "../../lib/api/ws/protocol";
import { BunJobs, ConfigError, MemoryDriver } from "../../lib/index";
import { testNamespace, waitFor, UNDER_LOAD_TIMEOUT } from "../helpers";

// Database servers, processes or bundles: see UNDER_LOAD_TIMEOUT.
setDefaultTimeout(UNDER_LOAD_TIMEOUT);

const KEYS = generateEncryptionKeys({ id: "jobs-ws" });
const decryptor = createDecryptor({ keys: KEYS.privateKey });

/** A value that must never be seen on the wire. */
const MARKER = "marker-7f3a-never-on-the-wire";

/** Undone after each test, last first. */
const cleanups: (() => unknown)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

/** A publishing context, closed after the test. */
function publishingJobs(): BunJobs {
  const jobs = new BunJobs({
    namespace: testNamespace("wsenc"),
    driver: new MemoryDriver(),
    logger: noopLogger,
    publishEvents: true,
  });
  cleanups.push(() => jobs.close());
  return jobs;
}

/** An API on a listening adapter, with the socket attached; encrypted unless `websocket` says otherwise. */
async function served(
  overrides: Partial<JobsApiConfig> = {},
  options: {
    /** Registers on the adapter before the API's router is mounted. */
    before?: (
      adapter: BunHttpAdapter,
      api: ReturnType<typeof createJobsApi>,
    ) => void;
  } = {},
) {
  const jobs = publishingJobs();
  const { logger, events } = createTestLogger();
  const api = createJobsApi({
    jobs,
    basePath: "/admin/jobs",
    authorize: () => true,
    logger,
    websocket: { encryption: { decryptor } },
    ...overrides,
  });
  const adapter = new BunHttpAdapter(0, { logger: noopLogger });
  if (options.before) {
    options.before(adapter, api);
  } else {
    adapter.use(api.basePath, api.router);
    api.websocket!.attach(adapter);
  }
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
    events,
    port: server.port!,
    origin: `http://127.0.0.1:${server.port}`,
    proxy,
  };
}

/** The part of a socket {@link connect} uses, plain or encrypted. */
interface Socket {
  onopen: ((event: never) => unknown) | null;
  onmessage: ((event: never) => unknown) | null;
  onclose: ((event: never) => unknown) | null;
  readonly readyState: number;
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
}

/** A client of the socket, encrypted unless `plain`. */
interface Client {
  /** The socket. */
  socket: Socket;
  /** Every message received, parsed. */
  frames: JobsApiServerMessage[];
  /** How it ended. */
  closed: Promise<{ code: number; reason: string }>;
  /** Whether it opened. */
  opened: Promise<boolean>;
  /** Sends a JSON message. */
  send: (message: unknown) => void;
  /** Waits for a message of a type. */
  next: <T extends JobsApiServerMessage["type"]>(
    type: T,
  ) => Promise<Extract<JobsApiServerMessage, { type: T }>>;
}

/** Connects to `port`'s socket, encrypted with `publicKey` unless it is `null`. */
async function connect(
  port: number,
  {
    publicKey = KEYS.publicKey,
    protocols = publicKey === null ? [] : [JOBS_API_WS_ENCRYPTED_SUBPROTOCOL],
    path = "/admin/jobs/ws",
  }: { publicKey?: string | null; protocols?: string[]; path?: string } = {},
): Promise<Client> {
  const url = `ws://127.0.0.1:${port}${path}`;
  let socket: Socket;
  if (publicKey === null) {
    socket = new WebSocket(url, protocols) as unknown as Socket;
  } else {
    const open = await createEncryptor({ publicKeys: publicKey })["~channel"]();
    socket = open(url, protocols) as unknown as Socket;
  }
  const frames: JobsApiServerMessage[] = [];
  socket.onmessage = ({ data }: { data: string }) => {
    frames.push(JSON.parse(data) as JobsApiServerMessage);
  };
  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    socket.onclose = ({ code, reason }: { code: number; reason: string }) =>
      resolve({ code, reason });
  });
  const opened = Promise.race([
    new Promise<boolean>((resolve) => {
      socket.onopen = () => resolve(true);
    }),
    closed.then(() => false),
  ]);
  cleanups.push(() => socket.close());
  return {
    socket,
    frames,
    closed,
    opened,
    send: (message) => socket.send(JSON.stringify(message)),
    next: async (type) => {
      let found: JobsApiServerMessage | undefined;
      await waitFor(
        () => {
          found = frames.find((frame) => frame.type === type);
          return found !== undefined;
        },
        {
          timeout: 5000,
          message: () =>
            `no ${type} frame arrived; got ${JSON.stringify(frames)}`,
        },
      );
      return found as never;
    },
  };
}

/** The headers of a WebSocket upgrade, for `fetch`. */
const UPGRADE_HEADERS = {
  Connection: "Upgrade",
  Upgrade: "websocket",
  "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
  "Sec-WebSocket-Version": "13",
};

/** Sends an upgrade, returning its status and problem code. */
async function upgradeAnswer(
  origin: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; code?: string; detail?: string }> {
  const response = await fetch(`${origin}/admin/jobs/ws`, {
    headers: { ...UPGRADE_HEADERS, ...headers },
  });
  const text = await response.text();
  let body: { code?: string; detail?: string } = {};
  try {
    body = JSON.parse(text) as typeof body;
  } catch {
    // A 101 or an empty answer.
  }
  return { status: response.status, code: body.code, detail: body.detail };
}

/** A text of every message the wire carried, as anyone on the way sees it. */
function wireText(wire: readonly { data: string | Uint8Array }[]): string {
  return wire
    .map(({ data }) =>
      typeof data === "string" ? data : new TextDecoder().decode(data),
    )
    .join("\n");
}

describe("an encrypted socket", () => {
  it("greets, subscribes and delivers events, with nothing readable on the wire", async () => {
    const h = await served();
    const client = await connect(h.proxy.port);
    expect(await client.opened).toBe(true);
    const hello = await client.next("hello");
    expect(hello).toMatchObject({ type: "hello", protocol: 1, mode: "both" });
    expect(h.api.websocket!.sessions).toBe(1);

    client.send({ op: "subscribe", id: "s1", channels: ["queue/mail"] });
    await client.next("ack");
    await h.jobs.queue("mail").add("send", { to: MARKER });
    const event = await client.next("event");
    expect(JSON.stringify(event)).toContain("queue/mail");

    // Every message both ways was binary, and none shows what it carried.
    expect(h.proxy.wire.length).toBeGreaterThan(3);
    expect(h.proxy.wire.every(({ data }) => typeof data !== "string")).toBe(
      true,
    );
    const seen = wireText(h.proxy.wire);
    for (const plain of [MARKER, "queue/mail", "subscribe", "hello", "ack"]) {
      expect(seen).not.toContain(plain);
    }
  });

  it("negotiates the encrypted subprotocol, and serves it on raw Bun.serve through upgrade()", async () => {
    const jobs = publishingJobs();
    const api = createJobsApi({
      jobs,
      basePath: "/admin/jobs",
      authorize: () => true,
      logger: noopLogger,
      websocket: { encryption: { decryptor } },
    });
    const server = Bun.serve({
      port: 0,
      async fetch(req, self) {
        const answer = await api.websocket!.upgrade(req, self as never);
        if (answer === undefined) return undefined;
        return answer ?? new Response("not found", { status: 404 });
      },
      websocket: api.websocket!.handler as never,
    });
    cleanups.push(async () => {
      await api.close();
      await server.stop(true);
    });
    const proxy = proxyTo(server.port!);
    cleanups.push(() => proxy.stop());
    const client = await connect(proxy.port);
    expect(await client.opened).toBe(true);
    expect((await client.next("hello")).protocol).toBe(1);
    expect(wireText(proxy.wire)).not.toContain("hello");

    const plain = await upgradeAnswer(`http://127.0.0.1:${server.port}`);
    expect(plain).toMatchObject({
      status: 400,
      code: "UNSUPPORTED_SUBPROTOCOL",
    });
  });

  it("refuses a plain client at the upgrade, with or without bun-jobs.v1", async () => {
    const h = await served();
    const offers: Record<string, string>[] = [
      {},
      { "Sec-WebSocket-Protocol": JOBS_API_WS_SUBPROTOCOL },
    ];
    for (const headers of offers) {
      expect(await upgradeAnswer(h.origin, headers)).toEqual({
        status: 400,
        code: "UNSUPPORTED_SUBPROTOCOL",
        detail:
          "Offer the bun-jobs.v1.encrypted subprotocol: this socket takes encrypted connections only",
      });
    }
    const plain = await connect(h.port, { publicKey: null });
    expect(await plain.opened).toBe(false);
    expect(h.api.websocket!.sessions).toBe(0);
  });

  it("takes plain and encrypted clients side by side with allowPlain", async () => {
    const h = await served({
      websocket: { encryption: { decryptor, allowPlain: true } },
    });
    const plain = await connect(h.port, {
      publicKey: null,
      protocols: [JOBS_API_WS_SUBPROTOCOL],
    });
    const bare = await connect(h.port, { publicKey: null });
    const sealed = await connect(h.proxy.port);
    expect(await plain.opened).toBe(true);
    expect(await bare.opened).toBe(true);
    expect(await sealed.opened).toBe(true);
    await plain.next("hello");
    await bare.next("hello");
    await sealed.next("hello");
    expect(h.api.websocket!.sessions).toBe(3);
    expect(wireText(h.proxy.wire)).not.toContain("hello");
    // Something else than either is still refused.
    expect(
      await upgradeAnswer(h.origin, { "Sec-WebSocket-Protocol": "chat" }),
    ).toMatchObject({ status: 400, code: "UNSUPPORTED_SUBPROTOCOL" });
  });

  it("is refused by a server without encryption, which says so in /meta", async () => {
    const h = await served({ websocket: {} });
    expect(
      await upgradeAnswer(h.origin, {
        "Sec-WebSocket-Protocol": JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
      }),
    ).toMatchObject({ status: 400, code: "UNSUPPORTED_SUBPROTOCOL" });
    const meta = (await (
      await fetch(`${h.origin}/admin/jobs/meta`)
    ).json()) as {
      websocket: { encrypted?: boolean };
    };
    expect(meta.websocket.encrypted).toBe(false);

    const sealed = await served();
    const sealedMeta = (await (
      await fetch(`${sealed.origin}/admin/jobs/meta`)
    ).json()) as { websocket: { encrypted?: boolean } };
    expect(sealedMeta.websocket.encrypted).toBe(true);
  });

  it("ends the connection when a message is changed on the way, either way", async () => {
    for (const to of ["server", "client"] as const) {
      const h = await served();
      // The hello and the answer pass; the next message in `to`'s direction is changed.
      h.proxy.change = (message, index) => {
        if (
          message.to !== to ||
          index === 0 ||
          typeof message.data === "string"
        )
          return [message.data];
        const changed = message.data.slice();
        changed[changed.length - 1] ^= 1;
        return [changed];
      };
      const client = await connect(h.proxy.port);
      expect(await client.opened).toBe(true);
      if (to === "server") {
        client.send({ op: "ping", id: "p1" });
      }
      const { code } = await client.closed;
      expect(code).toBe(4700);
      await waitFor(() => h.api.websocket!.sessions === 0, { timeout: 3000 });
      // Nothing after the changed message is delivered.
      if (to === "client") {
        expect(client.frames).toEqual([]);
      }
    }
  });

  it("refuses a hello for another key, and text after the keys are agreed", async () => {
    const h = await served();
    const stranger = await connect(h.proxy.port, {
      publicKey: generateEncryptionKeys({ id: "other" }).publicKey,
    });
    expect(await stranger.opened).toBe(false);
    expect((await stranger.closed).code).toBe(1008);

    // A sealed hello, then a plain message.
    h.proxy.change = (message, index) =>
      message.to === "server" && index === 1
        ? ['{"op":"ping","id":"p1"}']
        : [message.data];
    const client = await connect(h.proxy.port);
    expect(await client.opened).toBe(true);
    client.send({ op: "ping", id: "p1" });
    expect((await client.closed).code).toBe(4700);
    expect(client.frames.some((frame) => frame.type === "pong")).toBe(false);
  });

  it("compares the address the client sealed with `path`, for a proxy that changes it", async () => {
    const h = await served({
      basePath: "/jobs",
      websocket: { encryption: { decryptor, path: "/admin/jobs/ws" } },
    });
    h.proxy.rewrite = (target) => target.replace(/^\/admin\/jobs/, "/jobs");
    const client = await connect(h.proxy.port);
    expect(await client.opened).toBe(true);
    await client.next("hello");

    // Without `path`, the server compares the one that arrived, and refuses.
    const unset = await served({ basePath: "/jobs" });
    unset.proxy.rewrite = (target) => target.replace(/^\/admin\/jobs/, "/jobs");
    const refused = await connect(unset.proxy.port);
    expect(await refused.opened).toBe(false);
    expect(await refused.closed).toEqual({ code: 1008, reason: "WRONG_ROUTE" });
  });

  it("counts a connection waiting for its hello against maxConnections, and close() ends it", async () => {
    const h = await served({
      websocket: { encryption: { decryptor }, maxConnections: 1 },
    });
    // Opens, and never sends its hello.
    const silent = new WebSocket(`ws://127.0.0.1:${h.port}/admin/jobs/ws`, [
      JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
    ]);
    const silentClosed = new Promise<number>((resolve) => {
      silent.onclose = ({ code }) => resolve(code);
    });
    await new Promise<void>((resolve) => {
      silent.onopen = () => resolve();
    });
    await Bun.sleep(20);
    expect(
      await upgradeAnswer(h.origin, {
        "Sec-WebSocket-Protocol": JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
      }),
    ).toMatchObject({ status: 429, code: "CONNECTION_LIMIT" });
    await h.api.close();
    expect(await silentClosed).toBe(1001);
  });

  it("documents the encrypted subprotocol and the plain refusal in the AsyncAPI document", async () => {
    const h = await served();
    const doc = h.api.asyncapi() as unknown as {
      channels: { connection: Record<string, unknown> };
      servers: Record<string, Record<string, unknown>>;
    };
    const connection = doc.channels.connection;
    expect(connection["x-bun-jobs-subprotocol"]).toBe(
      JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
    );
    expect(String(connection.description)).toContain(
      "Encrypted connections (`bun-jobs.v1.encrypted`)",
    );
    const refusal = (
      connection["x-bun-jobs-upgrade-refusals"] as {
        code: string;
        description: string;
      }[]
    ).find((entry) => entry.code === "UNSUPPORTED_SUBPROTOCOL")!;
    expect(refusal.description).toContain("The connection is not encrypted");
    for (const server of Object.values(doc.servers)) {
      expect(server["x-bun-jobs-subprotocol"]).toBe(
        JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
      );
    }

    const mixed = await served({
      websocket: { encryption: { decryptor, allowPlain: true } },
    });
    const mixedDoc = mixed.api.asyncapi() as unknown as {
      channels: { connection: Record<string, unknown> };
    };
    expect(mixedDoc.channels.connection["x-bun-jobs-subprotocol"]).toBe(
      JOBS_API_WS_SUBPROTOCOL,
    );
  });

  it("refuses an encryption option that cannot work, at construction", () => {
    const jobs = publishingJobs();
    const build = (encryption: unknown) => () =>
      createJobsApi({
        jobs,
        basePath: "/admin/jobs",
        authorize: () => true,
        websocket: { encryption: encryption as never },
      });
    expect(build({ decryptor: {} })).toThrow(
      new ConfigError(
        "websocket.encryption.decryptor must be what createDecryptor() of @bunnery/encryption/server returns, of a version that encrypts channels",
      ),
    );
    expect(build(null)).toThrow(
      "websocket.encryption must be an object of { decryptor, path?, allowPlain? }",
    );
    expect(build({ decryptor, path: "ws" })).toThrow(
      'websocket.encryption.path must be a path starting with "/"',
    );
    expect(build({ decryptor, allowPlain: "false" })).toThrow(
      "websocket.encryption.allowPlain must be a boolean",
    );
  });

  it("logs a decryptor that fails, and closes with 1011", async () => {
    const failing: ChannelDecryptor = {
      "~channel": () => Promise.reject(new Error("key service down")),
    };
    const h = await served({
      websocket: { encryption: { decryptor: failing } },
    });
    const client = await connect(h.proxy.port);
    expect(await client.opened).toBe(false);
    expect(await client.closed).toMatchObject({
      code: 1011,
      reason: "ENCRYPTION_UNAVAILABLE",
    });
    await waitFor(() =>
      h.events.some(
        (event) =>
          event.message ===
          "jobs api could not open an encrypted connection's first message",
      ),
    );
  });
});

describe("behind encryptedRoute() on the API's base path", () => {
  it("refuses the upgrade when the route comes first, and serves it when the socket is attached first", async () => {
    // The route first: the upgrade GET carries no encrypted message.
    const late = await served(
      {},
      {
        before: (adapter, api) => {
          adapter.use(api.basePath, encryptedRoute(decryptor));
          adapter.use(api.basePath, api.router);
          api.websocket!.attach(adapter);
        },
      },
    );
    expect(
      await upgradeAnswer(late.origin, {
        "Sec-WebSocket-Protocol": JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
      }),
    ).toMatchObject({ status: 415, code: "ENCRYPTION_REQUIRED" });

    // The socket attached first: its guard answers the upgrade before the route.
    const early = await served(
      {},
      {
        before: (adapter, api) => {
          api.websocket!.attach(adapter);
          adapter.use(api.basePath, encryptedRoute(decryptor));
          adapter.use(api.basePath, api.router);
        },
      },
    );
    const client = await connect(early.proxy.port);
    expect(await client.opened).toBe(true);
    await client.next("hello");
    // And the API's routes are still encrypted only.
    const plain = await fetch(`${early.origin}/admin/jobs/meta`);
    expect(plain.status).toBe(415);
  });
});
