/**
 * An encrypted channel of `defineChannel()`, with a decryptor of the shape it
 * asks for and no cryptography: what the channel itself promises. That it is
 * never served without its decryptor, that nothing leaves in plain text, that
 * a frame it cannot send closes the socket instead of being skipped, and that
 * a plain channel is not touched. The real decryptor, its keys and its attacks
 * are tested in @bunnery/encryption.
 */
import type { ServerWebSocket } from "bun";
import type { ChannelDecryptor } from "../lib/index";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { z } from "zod";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { generateAsyncApi } from "../lib/docs/index";
import {
  channelContract,
  ConfigError,
  createTestLogger,
  defineChannel,
} from "../lib/index";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const end of cleanup.splice(0).reverse()) await end();
});

/** Waits until `check` is true. */
async function until(check: () => boolean): Promise<void> {
  const end = performance.now() + 3_000;
  while (!check()) {
    if (performance.now() > end) throw new Error("waited too long");
    await Bun.sleep(2);
  }
}

const spec = {
  path: "/rooms/:room",
  receives: { say: z.object({ text: z.string() }), join: null },
  sends: { said: z.object({ text: z.string() }), welcome: null },
  replies: { say: "said" },
} as const;
const contract = channelContract({ ...spec, encrypted: true });

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** Numbers the messages and reverses them: enough to see what went through it. */
function fakeDecryptor(limit = Infinity) {
  const calls: unknown[] = [];
  const turn = (text: string) => [...text].reverse().join("");
  const decryptor: ChannelDecryptor = {
    "~channel": async (hello, address) => {
      calls.push([decode(hello), address]);
      if (decode(hello) !== "hello") return "REFUSED_BY_TEST";
      let sealed = 0;
      let opened = 0;
      return {
        answer: encode("answer"),
        seal(message) {
          if (sealed >= limit) throw new RangeError("used up");
          const text = typeof message === "string" ? message : decode(message);
          return encode(`${sealed++}:${turn(text)}`);
        },
        open(frame) {
          const [number, text] = decode(frame).split(/:(.*)/s);
          if (Number(number) !== opened++) throw new Error("out of order");
          return turn(text);
        },
      };
    },
  };
  return { decryptor, calls };
}

/** A served encrypted channel. */
async function serve(
  decryptor: ChannelDecryptor,
  onOpen?: (ws: ServerWebSocket<unknown>) => void,
) {
  const channel = defineChannel(contract);
  const adapter = new BunHttpAdapter(0);
  if (onOpen !== undefined) adapter.webSocketAdapter.on("open", onOpen);
  const heard: string[] = [];
  adapter.ws(
    channel.path,
    channel.handler(
      {
        say(_ws, { text }) {
          heard.push(text);
          return { text };
        },
        join(ws) {
          ws.subscribe("all");
          void channel.send(ws, "said", { text: "joined" });
        },
      },
      { decryptor },
    ),
  );
  const { port } = await adapter.listen(0);
  cleanup.push(() => adapter.close());
  return { channel, adapter, heard, url: `ws://127.0.0.1:${port}/rooms/a?x=1` };
}

/** A raw client that says hello, unless told not to. */
async function connect(url: string, hello: string | undefined = "hello") {
  const socket = new WebSocket(url);
  socket.binaryType = "arraybuffer";
  const got: string[] = [];
  socket.onmessage = ({ data }) =>
    void got.push(
      typeof data === "string"
        ? `PLAIN ${data}`
        : decode(new Uint8Array(data as ArrayBuffer)),
    );
  const closed = new Promise<[number, string]>((resolve) => {
    socket.onclose = ({ code, reason }) => resolve([code, reason]);
  });
  await new Promise((resolve) => (socket.onopen = resolve));
  let sent = 0;
  const turn = (text: string) => [...text].reverse().join("");
  const say = (message: object) =>
    socket.send(encode(`${sent++}:${turn(JSON.stringify(message))}`));
  if (hello !== "") {
    socket.send(encode(hello));
    await Promise.race([until(() => got.length > 0), closed]);
  }
  cleanup.push(() => socket.close());
  return { socket, got, closed, say };
}

describe("defineChannel() with encrypted: true", () => {
  it("is not served without a decryptor, nor a plain one with one", () => {
    const { decryptor } = fakeDecryptor();
    const encrypted = defineChannel(contract);
    for (const options of [
      undefined,
      {},
      { decryptor: undefined },
      { decryptor: {} },
      { decryptor: { decrypt: () => {} } },
    ])
      expect(() => encrypted.handler({}, options as never)).toThrow(
        new ConfigError(
          'defineChannel("/rooms/:room"): the channel is encrypted, so handler() needs { decryptor }, what createDecryptor() of @bunnery/encryption/server returns',
        ),
      );
    expect(() => defineChannel(spec).handler({}, { decryptor })).toThrow(
      'defineChannel("/rooms/:room"): handler() got a decryptor, and the channel is not encrypted: declare it with encrypted: true',
    );
    encrypted.handler({}, { decryptor }); // control
    defineChannel(spec).handler({}); // control
  });

  it("gives the decryptor the address, and sends and hears only through it", async () => {
    const { decryptor, calls } = fakeDecryptor();
    const { url, heard } = await serve(decryptor);
    const { got, say } = await connect(url);
    expect(calls).toEqual([
      ["hello", { path: "/rooms/a", query: "x=1", subprotocol: undefined }],
    ]);
    say({ type: "say", id: "1", data: { text: "a" } });
    say({ type: "say", id: "2", data: { text: 5 } });
    await until(() => got.length === 3);
    expect(heard).toEqual(["a"]);
    expect(got[0]).toBe("answer");
    expect(got[1]).toStartWith("0:}");
    expect(got[2]).toStartWith("1:}"); // the error frame, sealed as well
    expect([...got[2]].reverse().join("")).toContain("VALIDATION");
  });

  it("closes on a refused hello, on text, and on a frame that does not open", async () => {
    const { decryptor } = fakeDecryptor();
    const { url, heard } = await serve(decryptor);
    const refused = await connect(url, "another");
    expect(await refused.closed).toEqual([1008, "REFUSED_BY_TEST"]);
    const plain = await connect(url, "");
    plain.socket.send('{"type":"say","data":{"text":"X"}}');
    expect(await plain.closed).toEqual([1008, "ENCRYPTION_REQUIRED"]);
    for (const frame of ["9:x", '{"type":"say","data":{"text":"X"}}']) {
      const broken = await connect(url);
      broken.socket.send(frame.startsWith("{") ? frame : encode(frame));
      // What was sent after it is not read either.
      broken.say({ type: "say", data: { text: "X" } });
      expect(await broken.closed).toEqual([4700, "ENCRYPTION_FAILED"]);
      expect(broken.got).toEqual(["answer"]);
    }
    expect(heard).toEqual([]);
  });

  it("closes when the keys have done their share, and when a frame was dropped", async () => {
    const used = fakeDecryptor(1);
    const { url } = await serve(used.decryptor);
    const { got, say, closed } = await connect(url);
    say({ type: "say", data: { text: "a" } });
    say({ type: "say", data: { text: "b" } });
    expect(await closed).toEqual([4700, "KEY_LIMIT"]);
    expect(got).toHaveLength(2);

    // Bun answers 0 for a message over the socket's limit of waiting bytes.
    let drops = false;
    const dropping = await serve(fakeDecryptor().decryptor, (ws) => {
      const send = ws.send.bind(ws);
      ws.send = ((data: string, compress?: boolean) =>
        drops ? 0 : send(data, compress)) as typeof ws.send;
    });
    const client = await connect(dropping.url);
    client.say({ type: "say", data: { text: "a" } });
    await until(() => client.got.length === 2); // control
    drops = true;
    client.say({ type: "say", data: { text: "b" } });
    expect(await client.closed).toEqual([4700, "FRAME_DROPPED"]);
  });

  it("keeps what is sent as the socket opens until the hello, whoever sends it", async () => {
    const statuses: number[] = [];
    const served = await serve(fakeDecryptor().decryptor, (ws) => {
      // Before the channel itself has heard of the socket.
      void served.channel
        .send(ws, "welcome")
        .then((status) => statuses.push(status));
    });
    const { got } = await connect(served.url);
    await until(() => got.length === 2);
    expect(got).toEqual(["answer", '0:}"emoclew":"epyt"{']);
    expect(statuses).toEqual([got[1].length]);
    // One that leaves without a hello was sent nothing.
    const silent = await connect(served.url, "");
    silent.socket.close();
    await until(() => statuses.length === 2);
    expect(statuses[1]).toBe(0);
    expect(silent.got).toEqual([]);
  });

  it("holds a handler that was given its own open and close to the same", async () => {
    const { decryptor } = fakeDecryptor();
    let limit = 10_000;
    const real = globalThis.setTimeout;
    const limits = spyOn(globalThis, "setTimeout").mockImplementation(((
      run: () => void,
      ms?: number,
    ) => real(run, ms === 10_000 ? limit : ms)) as never);
    cleanup.push(() => limits.mockRestore());
    const channel = defineChannel(contract);
    const adapter = new BunHttpAdapter(0);
    const statuses: number[] = [];
    let left = 0;
    adapter.ws(channel.path, {
      ...channel.handler(
        { join: (ws) => void ws.subscribe("all") },
        { decryptor },
      ),
      open(ws) {
        void channel.send(ws, "welcome").then((sent) => statuses.push(sent));
      },
      close() {
        left++;
      },
    });
    const { port } = await adapter.listen(0);
    cleanup.push(() => adapter.close());
    const url = `ws://127.0.0.1:${port}/rooms/a`;
    const publish = () =>
      channel.publish(adapter.server as never, "all", "welcome");

    const one = await connect(url);
    await until(() => one.got.length === 2);
    expect(statuses).toEqual([one.got[1].length]); // what its open() sent
    one.say({ type: "join" });
    await Bun.sleep(20);
    expect(await publish()).toBeGreaterThan(0);
    one.socket.close();
    await until(() => left === 1);
    expect(await publish()).toBe(0);

    // One that leaves without a hello is forgotten as it leaves.
    (await connect(url, "")).socket.close();
    await until(() => statuses.length === 2);
    limit = 150;
    const silent = await connect(url, "");
    expect(await silent.closed).toEqual([1008, "HELLO_TIMEOUT"]);
    await until(() => statuses.length === 3);
    expect(statuses.slice(1)).toEqual([0, 0]);
  });

  it("logs a failure of its own once, however many hellos meet it", async () => {
    let now = 1_000;
    const clock = spyOn(performance, "now").mockImplementation(() => now);
    cleanup.push(() => clock.mockRestore());
    const down = [new Error("down"), new Error("still down")];
    let at = 0;
    const { url } = await serve({
      // Within a load's time the same error answers every hello.
      "~channel": () => Promise.reject(down[at]),
    });
    const lines = spyOn(console, "error").mockImplementation(() => {});
    cleanup.push(() => lines.mockRestore());
    const hellos = async () => {
      for (let i = 0; i < 5; i++) {
        const { closed } = await connect(url);
        expect(await closed).toEqual([1011, "ENCRYPTION_UNAVAILABLE"]);
      }
    };
    await hellos();
    expect(lines).toHaveBeenCalledTimes(1);
    expect(Bun.inspect(lines.mock.calls[0])).toContain("down");
    at = 1; // the next load, which failed as well
    await hellos();
    expect(lines).toHaveBeenCalledTimes(1);
    now += 10_000;
    await hellos();
    expect(lines).toHaveBeenCalledTimes(2);
  });

  it("logs a hello it could not open through handler()'s logger, beside the decryptor", async () => {
    const { logger, events } = createTestLogger();
    const routerLogger = createTestLogger();
    const lines = spyOn(console, "error").mockImplementation(() => {});
    cleanup.push(() => lines.mockRestore());
    const channel = defineChannel(contract);
    const adapter = new BunHttpAdapter(0, { logger: routerLogger.logger });
    adapter.ws(
      channel.path,
      channel.handler(
        { say: (_ws, { text }) => ({ text }), join: () => {} },
        {
          decryptor: {
            "~channel": () => Promise.reject(new Error("keys not loaded")),
          },
          logger,
        },
      ),
    );
    const { port } = await adapter.listen(0);
    cleanup.push(() => adapter.close());
    const { closed } = await connect(`ws://127.0.0.1:${port}/rooms/a`);
    expect(await closed).toEqual([1011, "ENCRYPTION_UNAVAILABLE"]);
    expect(events.map((event) => [event.level, event.error?.message])).toEqual([
      ["error", "keys not loaded"],
    ]);
    expect(events[0]?.message).toContain(
      "a client's hello could not be opened",
    );
    expect([routerLogger.events.length, lines.mock.calls.length]).toEqual([
      0, 0,
    ]);
  });

  it("publishes on the server it is given, when two serve the channel", async () => {
    const { decryptor } = fakeDecryptor();
    const channel = defineChannel(contract);
    const handler = channel.handler(
      { join: (ws) => void ws.subscribe("all") },
      { decryptor },
    );
    const start = async () => {
      const adapter = new BunHttpAdapter(0);
      adapter.ws(channel.path, handler);
      const { port } = await adapter.listen(0);
      cleanup.push(() => adapter.close());
      const client = await connect(`ws://127.0.0.1:${port}/rooms/a`);
      client.say({ type: "join" });
      return { adapter, client };
    };
    const served = [await start(), await start()];
    await Bun.sleep(30);
    for (const { adapter, client } of served) {
      const before = client.got.length;
      const all = () => served.map((each) => each.client.got.length);
      const [one, two] = all();
      await channel.publish(adapter.server as never, "all", "welcome");
      await until(() => client.got.length === before + 1);
      await Bun.sleep(30);
      const [oneAfter, twoAfter] = all();
      expect(oneAfter + twoAfter).toBe(one + two + 1);
    }
  });

  it("publishes from a socket on that socket's server alone, as a plain one does", async () => {
    const { decryptor } = fakeDecryptor();
    for (const encrypted of [false, true]) {
      const channel = defineChannel(
        encrypted ? contract : channelContract(spec),
      );
      const handlers = {
        join: (ws: ServerWebSocket<never>) => void ws.subscribe("all"),
        say: (ws: ServerWebSocket<never>) =>
          void channel.publish(ws as never, "all", "welcome"),
      };
      const handler = channel.handler(
        handlers as never,
        encrypted ? { decryptor } : undefined,
      );
      const adapters = [new BunHttpAdapter(0), new BunHttpAdapter(0)];
      for (const adapter of adapters) {
        adapter.ws(channel.path, handler);
        await adapter.listen(0);
        cleanup.push(() => adapter.close());
      }
      const join = async ({ server }: BunHttpAdapter) => {
        const client = await connect(
          `ws://127.0.0.1:${server!.port}/rooms/a`,
          encrypted ? "hello" : "",
        );
        const say = (message: object) =>
          encrypted
            ? client.say(message)
            : client.socket.send(JSON.stringify(message));
        say({ type: "join" });
        return { client, say };
      };
      const clients = [
        await join(adapters[0]),
        await join(adapters[0]),
        await join(adapters[1]),
      ];
      await Bun.sleep(30);
      const [sender, beside, elsewhere] = clients.map(({ client }) => client);
      const before = [sender, beside, elsewhere].map(({ got }) => got.length);
      clients[0].say({ type: "say", data: { text: "x" } });
      await until(() => beside.got.length === before[1] + 1);
      await Bun.sleep(30);
      expect(
        [sender, beside, elsewhere].map(
          ({ got }, at) => got.length - before[at],
        ),
      ).toEqual([0, 1, 0]);
    }
  });

  it("publishes to its own sockets alone, and forgets those that closed", async () => {
    const { decryptor } = fakeDecryptor();
    const { url, channel, adapter } = await serve(decryptor);
    const [one, two] = [await connect(url), await connect(url)];
    const silent = await connect(url, "");
    for (const { say, got } of [one, two]) {
      say({ type: "join" });
      await until(() => got.length === 2);
    }
    const publish = () =>
      channel.publish(adapter.server as never, "all", "said", { text: "n" });
    const bytes = await publish();
    await until(() => one.got.length === 3 && two.got.length === 3);
    expect(bytes).toBe(one.got[2].length * 2);
    two.socket.close();
    await two.closed;
    await Bun.sleep(20);
    expect(await publish()).toBe(one.got[2].length);
    expect(silent.got).toEqual([]);
  });

  it("is marked in an AsyncAPI document, and a plain one is not", () => {
    const { decryptor } = fakeDecryptor();
    const documentOf = (encrypted: boolean) => {
      const adapter = new BunHttpAdapter(0);
      if (encrypted) {
        const channel = defineChannel(contract);
        adapter.ws(
          channel.path,
          channel.checks(),
          channel.handler({}, { decryptor }),
        );
      } else {
        const channel = defineChannel(spec);
        adapter.ws(channel.path, channel.checks(), channel.handler({}));
      }
      const options = { title: "t", version: "1" };
      const { document } = generateAsyncApi(adapter, options);
      const channels = document.channels as Record<
        string,
        Record<string, unknown>
      >;
      return Object.values(channels)[0];
    };
    expect(documentOf(true)["x-bunnery-encryption"]).toBe(true);
    expect(documentOf(true).description).toContain(
      "Every message is encrypted, both ways",
    );
    expect(documentOf(false)).not.toHaveProperty("x-bunnery-encryption");
  });
});
