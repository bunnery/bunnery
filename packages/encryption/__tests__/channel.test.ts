/**
 * An encrypted channel between a served app and the real client: what a
 * plain channel does, it does too, and nothing goes out before both sides
 * have the keys. What somebody on the way can do is in
 * `channelTampering.test.ts`.
 */
import type { ChannelOpenOptions, Served } from "./channelHelpers";
import { Buffer } from "node:buffer";
import { channel } from "@bunnery/client/channel";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { createEncryptor } from "../lib";
import { openChannelSocket } from "../lib/channel";
import { frameNonces } from "../lib/channelFormat";
import { createDecryptor } from "../lib/server";
import {
  api,
  keys,
  open,
  proxyTo,
  secret,
  serve,
  until,
} from "./channelHelpers";
import { pair, withoutMlKem } from "./helpers";
import { QUERIES } from "./httpHelpers";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const end of cleanup.splice(0).reverse()) await end();
});

const fast = { initialMs: 5, maxMs: 20 };

/** A served channel, a proxy that records, and a client through it. */
async function setUp(
  server: Parameters<typeof serve>[1] = {},
  client: ChannelOpenOptions = {},
) {
  const served: Served = await serve(secret, server);
  cleanup.push(served.stop);
  const proxy = proxyTo(served.port);
  cleanup.push(proxy.stop);
  const { client: apiClient, logged } = api(proxy.port);
  const connect = (options: ChannelOpenOptions = {}) => {
    const room = channel(apiClient, secret, {
      params: { room: "lobby" },
      encryptor: createEncryptor({ publicKeys: keys.publicKey }),
      reconnect: fast,
      ...client,
      ...options,
    });
    cleanup.push(() => room.close());
    const news: string[] = [];
    room.on("news", ({ text }) => void news.push(text));
    return { room, news };
  };
  return { served, proxy, logged, connect, ...connect() };
}

describe("an encrypted channel", () => {
  it("sends, asks and hears as a plain one, and nothing is readable on the way", async () => {
    const { room, news, served, proxy } = await setUp();
    expect(await room.request("say", { text: "marker ✓" })).toEqual({
      text: "MARKER ✓",
    });
    room.send("tell", { text: "marker two" });
    await until(() => news.length === 1);
    expect(news).toEqual(["heard marker two"]);
    expect(served.heard).toEqual(["marker ✓", "marker two"]);
    // The hello and the answer, then one frame for each message.
    expect(proxy.wire.map(({ to }) => to)).toEqual([
      "server",
      "client",
      "server",
      "client",
      "server",
      "client",
    ]);
    for (const { data } of proxy.wire) {
      expect(data).toBeInstanceOf(Uint8Array);
      expect(Buffer.from(data as Uint8Array).toString("latin1")).not.toContain(
        "marker",
      );
    }
  });

  it("works with the classic suite, where there is no ML-KEM", async () => {
    await withoutMlKem(async () => {
      const { room, proxy } = await setUp();
      expect(await room.request("say", { text: "a" })).toEqual({ text: "A" });
      expect((proxy.wire[0].data as Uint8Array)[3]).toBe(1);
    });
    const { room, proxy } = await setUp();
    expect(await room.request("say", { text: "a" })).toEqual({ text: "A" });
    expect((proxy.wire[0].data as Uint8Array)[3]).toBe(2); // control
  });

  it("keeps hundreds of messages in order, both ways", async () => {
    const { room, news, served } = await setUp();
    const all = Array.from({ length: 300 }, (_, index) => `${index}`);
    await room.request("say", { text: "open" });
    for (const text of all) room.send("tell", { text });
    await until(() => news.length === all.length);
    expect(served.heard).toEqual(["open", ...all]);
    expect(news).toEqual(all.map((text) => `heard ${text}`));
  });

  it("carries a message of a million characters", async () => {
    const { room } = await setUp({
      websocket: { maxPayloadLength: 2 ** 22 },
    });
    const text = "a".repeat(1_000_000);
    const reply = await room.request("say", { text });
    expect(reply.text).toBe(text.toUpperCase());
  });

  it("sends the server's validation errors encrypted too", async () => {
    const { room, proxy } = await setUp({}, { validate: false });
    const failed = room.request("say", { text: 5 } as never);
    await expect(failed).rejects.toMatchObject({ code: "VALIDATION" });
    expect(proxy.wire.at(-1)).toMatchObject({ to: "client" });
    expect(proxy.wire.every(({ data }) => typeof data !== "string")).toBe(true);
  });

  it("has new keys on every connection, and sends what waited with the new ones", async () => {
    const { room, proxy, served } = await setUp();
    await room.request("say", { text: "same" });
    proxy.change = ({ to, data }) => (to === "server" ? [] : [data]);
    // Never arrives; sent again, sealed anew, on the next connection.
    const retried = room.request("say", { text: "same" }, { retry: true });
    await until(() => proxy.wire.length === 5);
    proxy.change = ({ data }) => [data];
    proxy.cut();
    await until(() => room.state === "reconnecting");
    room.send("tell", { text: "waited" });
    expect(await retried).toEqual({ text: "SAME" });
    await until(() => served.heard.includes("waited"));
    expect(proxy.connections).toBe(2);
    const sent = proxy.wire.filter(({ to }) => to === "server");
    const hexes = sent.map(({ data }) =>
      Buffer.from(data as Uint8Array).toString("hex"),
    );
    expect(new Set(hexes).size).toBe(hexes.length);
  });

  it("is not encrypted twice, nor shared with another encryptor's", async () => {
    const { connect, proxy, room } = await setUp();
    await room.request("say", { text: "a" });
    const other = connect(); // another encryptor
    await other.room.request("say", { text: "b" });
    expect(proxy.connections).toBe(2);
    const encryptor = createEncryptor({ publicKeys: keys.publicKey });
    const [one, two] = [connect({ encryptor }), connect({ encryptor })];
    await one.room.request("say", { text: "c" });
    await two.room.request("say", { text: "d" });
    expect(proxy.connections).toBe(3); // control: one socket for one encryptor
  });

  it("gives the message sent before close() its way out", async () => {
    const { room, served } = await setUp();
    await room.request("say", { text: "a" });
    room.send("tell", { text: "last" });
    room.close();
    await until(() => served.heard.includes("last"));
    await until(() => served.sockets.size === 0);
  });

  it("opens no connection when it is closed while it is made", async () => {
    const { room, proxy, served } = await setUp();
    room.close();
    await Bun.sleep(50);
    expect(proxy.wire).toEqual([]);
    expect(served.sockets.size).toBe(0);
  });
});

describe("publish() on an encrypted channel", () => {
  it("encrypts for each subscriber, and counts as a plain one does", async () => {
    const { connect, served, proxy, room, news } = await setUp();
    const others = [connect(), connect()];
    await room.request("say", { text: "hello" });
    expect(await served.publish("all", "nobody")).toBe(0);
    for (const each of [{ room, news }, others[0]]) {
      each.room.send("join", { topic: "all" });
      await until(() => each.news.length === 1);
    }
    await others[1].room.request("say", { text: "not subscribed" });
    const before = proxy.wire.length;
    const bytes = await served.publish("all", "marker");
    await until(() => news.length === 2 && others[0].news.length === 2);
    const frames = proxy.wire.slice(before);
    expect(frames).toHaveLength(2);
    expect(bytes).toBe(frames.reduce((sum, { data }) => sum + data.length, 0));
    // One message, two ciphertexts.
    expect(frames[0].data).not.toEqual(frames[1].data);
    expect(others[1].news).toEqual([]);
    // From a socket: the others hear it, and it does not.
    room.send("leave");
    await until(() => others[0].news.length === 3);
    expect(news).toHaveLength(2);
  });

  it("reaches the sockets of its own server only, when the channel is served twice", async () => {
    const [one, two] = [await setUp(), await setUp()];
    for (const { room, news } of [one, two]) {
      room.send("join", { topic: "all" });
      await until(() => news.length === 1);
    }
    expect(await one.served.publish("all", "x")).toBeGreaterThan(0);
    await until(() => one.news.length === 2);
    expect(two.news).toHaveLength(1);
  });

  it("server.publish() goes round it: its text is refused, and the client connects again", async () => {
    const { room, news, served, logged, proxy } = await setUp();
    room.send("join", { topic: "all" });
    await until(() => news.length === 1);
    const text = JSON.stringify({ type: "news", data: { text: "plain" } });
    (served.adapter.server as Bun.Server<unknown>).publish("all", text);
    await until(() => proxy.connections === 2);
    expect(news).toEqual(["joined all"]);
    expect(logged.join()).toContain("ENCRYPTION_FAILED");
  });
});

describe("what the server sends before the hello", () => {
  it("waits for it, and is sent encrypted", async () => {
    const { defineChannel, BunHttpAdapter } = await import("@bunnery/common");
    const greeting = defineChannel(secret);
    const adapter = new BunHttpAdapter(0);
    const results: number[] = [];
    adapter.webSocketAdapter.on("open", (ws) => {
      void greeting
        .send(ws, "news", { text: "marker: welcome" })
        .then((status) => results.push(status));
    });
    adapter.ws(
      greeting.path,
      greeting.handler(
        { say: (_ws, { text }) => ({ text }) },
        { decryptor: createDecryptor({ keys: keys.privateKey }) },
      ),
    );
    const { port } = await adapter.listen(0);
    cleanup.push(() => adapter.close());
    const proxy = proxyTo(Number(port));
    cleanup.push(proxy.stop);
    const room = channel(api(proxy.port).client, secret, {
      params: { room: "a" },
      encryptor: createEncryptor({ publicKeys: keys.publicKey }),
    });
    cleanup.push(() => room.close());
    const news: string[] = [];
    room.on("news", ({ text }) => void news.push(text));
    await until(() => news.length === 1);
    expect(news).toEqual(["marker: welcome"]);
    expect(results[0]).toBeGreaterThan(0);
    expect(proxy.wire.map(({ to }) => to)).toEqual([
      "server",
      "client",
      "client",
    ]);
    // A socket that never says hello is sent nothing.
    const plain = new WebSocket(`ws://127.0.0.1:${port}/rooms/a`);
    const got: unknown[] = [];
    plain.onmessage = ({ data }) => void got.push(data);
    plain.onopen = () => plain.close();
    await until(() => results.length === 2);
    expect(results[1]).toBe(0);
    expect(got).toEqual([]);
  });
});

describe("an end", () => {
  it("is told once, and nothing is sent after it", async () => {
    const { proxy, room } = await setUp();
    // Only the socket below is to be heard in the proxy.
    await room.request("say", { text: "control" });
    room.close();
    const seal = (
      createEncryptor({ publicKeys: keys.publicKey }) as unknown as {
        "~seal": Parameters<typeof openChannelSocket>[0];
      }
    )["~seal"];
    const open = async () => {
      const socket = openChannelSocket(
        seal,
        `ws://127.0.0.1:${proxy.port}/rooms/a`,
        [],
      );
      const ends: string[] = [];
      socket.onclose = ({ code, reason }) => ends.push(`${code} ${reason}`);
      await new Promise<void>((resolve) => {
        socket.onopen = () => resolve();
      });
      return { socket, ends };
    };
    const say = JSON.stringify({ type: "say", data: { text: "a" } });
    const bad = await open();
    proxy.change = ({ to, data }) => (to === "client" ? ["plain"] : [data]);
    bad.socket.send(say);
    await until(() => bad.ends.length > 0);
    const sent = proxy.wire.length;
    for (let i = 0; i < 5; i++) bad.socket.send(say);
    await Bun.sleep(200);
    expect(bad.ends).toEqual(["4700 ENCRYPTION_FAILED"]);
    expect(proxy.wire.length).toBe(sent);
    // Control: untouched, the same socket goes on and ends as it is closed.
    proxy.change = ({ data }) => [data];
    const good = await open();
    const before = proxy.wire.length;
    good.socket.send(say);
    await until(() => proxy.wire.length >= before + 2);
    good.socket.close(1000, "done");
    await until(() => good.ends.length > 0);
    expect(good.ends).toEqual(["1000 done"]);
  });
});

describe("the hello", () => {
  it("seals the path and the query as they arrive, however they are written", async () => {
    const { served, room } = await setUp();
    await room.request("say", { text: "control" });
    const seal = (
      createEncryptor({ publicKeys: keys.publicKey }) as unknown as {
        "~seal": Parameters<typeof openChannelSocket>[0];
      }
    )["~seal"];
    const refused: unknown[] = [];
    for (const path of ["/rooms/caf%C3%A9", "/rooms/a%2Fb", "/rooms/é b"])
      for (const query of QUERIES.filter((each) => !each.includes("#"))) {
        const url = `ws://127.0.0.1:${served.port}${path}${query}`;
        const socket = openChannelSocket(seal, url, []);
        const outcome = await new Promise((resolve) => {
          socket.onopen = () => resolve("open");
          socket.onclose = ({ code, reason }) => resolve([code, reason]);
        });
        if (outcome !== "open") refused.push([path, query, outcome]);
        socket.close();
      }
    expect(refused).toEqual([]);
  }, 30_000);

  it("is compared with the path the client called, behind a proxy that changes it", async () => {
    const paths: string[] = [];
    const behind = await setUp(
      {
        path: ({ path }) => {
          paths.push(path);
          return `/v1${path}`;
        },
      },
      {},
    );
    behind.proxy.rewrite = (target) => target.replace(/^\/v1/, "");
    const { client } = api(behind.proxy.port);
    const room = channel(
      {
        ...client,
        url: () => `http://127.0.0.1:${behind.proxy.port}/v1/rooms/a?x=1`,
      } as never,
      secret,
      {
        params: { room: "a" },
        encryptor: createEncryptor({ publicKeys: keys.publicKey }),
      },
    );
    cleanup.push(() => room.close());
    expect(await room.request("say", { text: "a" })).toEqual({ text: "A" });
    expect(paths).toContain("/rooms/a");
    // Control: without the prefix it is another path, and refused for good.
    await expect(
      behind.connect().room.request("say", { text: "a" }),
    ).rejects.toMatchObject({ code: 1008, reason: "WRONG_ROUTE" });
  });

  it.each([
    ["an unknown key", "UNKNOWN_KEY", () => pair("other").publicKey, {}],
    [
      "another key of the same id",
      "DECRYPTION_FAILED",
      () => pair().publicKey,
      {},
    ],
    [
      "another audience",
      "DECRYPTION_FAILED",
      () => keys.publicKey,
      { audience: "a" },
    ],
  ])(
    "with %s is refused for good: %s",
    async (_name, reason, publicKeys, more) => {
      const { connect, proxy } = await setUp();
      const { room } = connect({
        encryptor: createEncryptor({ publicKeys: publicKeys(), ...more }),
      });
      await expect(room.request("say", { text: "a" })).rejects.toMatchObject({
        code: 1008,
        reason,
      });
      expect(room.state).toBe("closed");
      const { connections } = proxy;
      await Bun.sleep(60);
      expect(proxy.connections).toBe(connections); // it does not try again
    },
  );

  it("of the classic suite is refused by a server that requires post-quantum", async () => {
    const decryptor = createDecryptor({
      keys: keys.privateKey,
      requirePostQuantum: true,
    });
    await withoutMlKem(async () => {
      const { room } = await setUp({ decryptor });
      await expect(room.request("say", { text: "a" })).rejects.toMatchObject({
        reason: "POST_QUANTUM_REQUIRED",
      });
    });
    const { room } = await setUp({ decryptor });
    expect(await room.request("say", { text: "a" })).toEqual({ text: "A" });
  });

  it("loads the keys again once when its key is gone, and connects", async () => {
    const old = pair("old");
    const loads: string[] = [];
    const encryptor = createEncryptor({
      publicKeys: async () => {
        loads.push("load");
        return loads.length === 1 ? old.publicKey : keys.publicKey;
      },
    });
    const { room } = await setUp({}, { encryptor });
    expect(await room.request("say", { text: "a" })).toEqual({ text: "A" });
    expect(loads).toHaveLength(2);
  });

  it("does not wait for ever for the keys it loads again", async () => {
    const served = await setUp();
    served.room.close();
    const real = globalThis.setTimeout;
    const limits = spyOn(globalThis, "setTimeout").mockImplementation(((
      run: () => void,
      ms?: number,
    ) => real(run, ms === 10_000 ? 500 : ms)) as never);
    cleanup.push(() => limits.mockRestore());
    let loads = 0;
    let hangs = true;
    const encryptor = createEncryptor({
      publicKeys: () => {
        if (loads++ === 0) return pair("old").publicKey;
        return hangs ? new Promise<string>(() => {}) : keys.publicKey;
      },
    });
    const { room } = served.connect({
      encryptor,
      reconnect: false,
    });
    await expect(room.request("say", { text: "a" })).rejects.toMatchObject({
      code: 4700,
      reason: "the public key could not be loaded: it took over 10 s",
    });
    expect(loads).toBe(2);
    expect(room.state).toBe("closed");
    // The load that hung is not waited for again, neither after a refused key
    // nor on a new connection.
    const again = served.connect({ encryptor });
    await until(() => loads === 4);
    hangs = false;
    // The hello that hung takes its connection, and a request, with it.
    expect(
      await again.room.request("say", { text: "a" }, { retry: true }),
    ).toEqual({ text: "A" });
  });

  it("is tried again when the keys cannot be loaded, and the server is told a code", async () => {
    let up = false;
    const encryptor = createEncryptor({
      publicKeys: async () => {
        if (!up) throw new Error("the marker service is down");
        return keys.publicKey;
      },
    });
    const { room, logged, proxy } = await setUp({}, { encryptor });
    await until(() => logged.length > 0);
    expect(logged[0]).toContain("the marker service is down");
    up = true;
    expect(await room.request("say", { text: "a" })).toEqual({ text: "A" });
    expect(proxy.closes[0]).toMatchObject({
      by: "client",
      code: 4700,
      reason: "KEY_UNAVAILABLE",
    });
  });

  it("is the server's failure when the server cannot load its keys", async () => {
    let up = false;
    const decryptor = createDecryptor({
      keys: async () => {
        if (!up) throw new Error("the marker vault is down");
        return keys.privateKey;
      },
    });
    const logs = spyOn(console, "error").mockImplementation(() => {});
    cleanup.push(() => logs.mockRestore());
    const { room, proxy } = await setUp({ decryptor });
    await until(() => proxy.closes.length > 0);
    expect(proxy.closes[0]).toMatchObject({
      code: 1011,
      reason: "ENCRYPTION_UNAVAILABLE",
    });
    up = true;
    await until(() => room.state === "open");
    expect(await room.request("say", { text: "a" })).toEqual({ text: "A" });
  });

  it("that does not come in time closes the connection", async () => {
    const { served } = await setUp();
    const real = globalThis.setTimeout;
    const spy = spyOn(globalThis, "setTimeout").mockImplementation(((
      run: () => void,
      ms?: number,
    ) => real(run, ms === 10_000 ? 40 : ms)) as never);
    cleanup.push(() => spy.mockRestore());
    const silent = new WebSocket(`ws://127.0.0.1:${served.port}/rooms/a`);
    const end = await new Promise<CloseEvent>((resolve) => {
      silent.onclose = resolve;
    });
    expect([end.code, end.reason]).toEqual([1008, "HELLO_TIMEOUT"]);
  });

  it("that is not answered in time ends the connection, and another is made", async () => {
    const { proxy, connect, room: first } = await setUp();
    await first.request("say", { text: "control" });
    first.close();
    proxy.change = ({ to, data }) => (to === "client" ? [] : [data]);
    // The next connection waits 300 ms in place of 10 s; the one after has them all.
    const next = proxy.connections + 1;
    const real = globalThis.setTimeout;
    const spy = spyOn(globalThis, "setTimeout").mockImplementation(((
      run: () => void,
      ms?: number,
    ) =>
      real(
        run,
        ms === 10_000 && proxy.connections <= next ? 300 : ms,
      )) as never);
    cleanup.push(() => spy.mockRestore());
    const { room } = connect();
    await until(() =>
      proxy.closes.some(({ reason }) => reason === "ANSWER_TIMEOUT"),
    );
    proxy.change = ({ data }) => [data];
    expect(await room.request("say", { text: "a" })).toEqual({ text: "A" });
  });
});

describe("a connection that is sent more than it can open", () => {
  it("fails, rather than leave a message out", async () => {
    const { room, served, proxy } = await setUp({}, {});
    await room.request("say", { text: "a" });
    const decrypt = spyOn(crypto.subtle, "decrypt").mockImplementation(
      () => new Promise(() => {}),
    );
    cleanup.push(() => decrypt.mockRestore());
    const text = "x".repeat(2 ** 20);
    const [socket] = served.sockets;
    let sent = 0;
    for (; sent < 80 && proxy.connections === 1; sent++) {
      room.send("tell", { text: "more" });
      socket.sendBinary(new Uint8Array(text.length));
      await Bun.sleep(1);
    }
    await until(() =>
      proxy.closes.some(({ reason }) => reason === "TOO_MUCH_WAITING"),
    );
    expect(sent).toBeGreaterThan(60); // not before 64 MiB
  }, 20_000);
});

describe("a direction's frame numbers", () => {
  it("end with the key, before one is used twice", () => {
    const nonces = frameNonces(new Uint8Array(12), 3, 100);
    const used = [nonces(1), nonces(1), nonces(1)].map(String);
    expect(new Set(used).size).toBe(3);
    expect(() => nonces(1)).toThrow(RangeError);
    expect(() => nonces(0)).toThrow(RangeError);
    const bytes = frameNonces(new Uint8Array(12), 1_000, 100);
    bytes(100);
    expect(() => bytes(1)).toThrow(RangeError);
  });
});

describe("without encryption", () => {
  it("the same channel sends readable text, as before", async () => {
    const served = await serve(open);
    cleanup.push(served.stop);
    const proxy = proxyTo(served.port);
    cleanup.push(proxy.stop);
    const room = channel(api(proxy.port).client, open, {
      params: { room: "a" },
    });
    cleanup.push(() => room.close());
    expect(await room.request("say", { text: "marker" })).toEqual({
      text: "MARKER",
    });
    expect(proxy.wire).toMatchObject([
      { to: "server", data: expect.stringContaining("marker") as string },
      { to: "client", data: expect.stringContaining("MARKER") as string },
    ]);
  });
});
