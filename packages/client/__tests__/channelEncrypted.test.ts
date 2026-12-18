/**
 * `channel()` with an `encryptor`: one of the shape it asks for, without
 * cryptography, over no network. What the client promises: no socket but the
 * encryptor's is ever opened, what waits goes out on the connection that is
 * open when it does, and a connection that cannot be made or breaks is tried
 * again. The real encryptor, and its attacks, are tested in
 * @bunnery/encryption.
 */
import { channelContract, ConfigError } from "@bunnery/contract";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { z } from "zod";
import type { ChannelEncryptor, ChannelExchange } from "../lib/channel";
import { channel } from "../lib/channel";
import { createClient } from "../lib/index";
import { typedDataChannel } from "../lib/webrtc";
import { generateRoutes } from "../lib/codegen/index";

const spec = {
  path: "/rooms/:room",
  receives: { say: z.object({ text: z.string() }) },
  sends: { said: z.object({ text: z.string() }) },
  replies: { say: "said" },
} as const;
const secret = channelContract({ ...spec, encrypted: true });
const plain = channelContract(spec);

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

type Socket = ReturnType<Awaited<ReturnType<ChannelEncryptor["~channel"]>>>;

/** A socket the test plays the server of. */
class FakeSocket implements Socket {
  readyState = 0;
  bufferedAmount = 0;
  readonly sent: unknown[] = [];
  readonly closes: unknown[] = [];
  onopen: (() => unknown) | null = null;
  onmessage: ((event: never) => unknown) | null = null;
  onclose: ((event: never) => unknown) | null = null;
  constructor(
    readonly url: string,
    readonly protocols: readonly string[],
  ) {}
  send = (data: unknown): void => void this.sent.push(data);
  close = (...with_: unknown[]): void => {
    this.closes.push(with_);
    this.readyState = 3;
  };
  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }
  end(code: number, reason: string): void {
    this.readyState = 3;
    this.onclose?.({ code, reason } as never);
  }
}

/** An encryptor whose sockets the test holds. */
function fakeEncryptor(load: () => Promise<void> = async () => {}) {
  const sockets: FakeSocket[] = [];
  const encryptor: ChannelEncryptor = {
    "~channel": async () => {
      await load();
      return (url, protocols) => {
        const socket = new FakeSocket(url, protocols);
        sockets.push(socket);
        return socket;
      };
    },
  };
  return { encryptor, sockets };
}

/** A client that keeps what it logs, and that fails when a plain `WebSocket` is made. */
function setUp() {
  const logged: string[] = [];
  const log = (...parts: unknown[]) => void logged.push(parts.join(" "));
  const native = spyOn(globalThis, "WebSocket").mockImplementation((() => {
    throw new Error("a plain WebSocket was opened");
  }) as never);
  cleanup.push(() => native.mockRestore());
  const api = createClient({
    baseUrl: "http://api.test",
    logger: { warn: log, error: log, debug: log },
  });
  return { api, logged, native };
}

const reconnect = { initialMs: 1, maxMs: 2 };
const params = { room: "a" };

describe("channel() of an encrypted channel", () => {
  it("is not opened without an encryptor, nor a plain one with one", () => {
    const { api, native } = setUp();
    const { encryptor, sockets } = fakeEncryptor();
    const options = { params } as never;
    const missing = new ConfigError(
      'channel("/rooms/:room"): the channel is encrypted, so it needs the encryptor option, what createEncryptor() of @bunnery/encryption returns',
    );
    expect(() => channel(api, secret, options)).toThrow(missing);
    expect(() =>
      channel(api, { path: "/rooms/:room", encrypted: true }, options),
    ).toThrow(missing);
    expect(() =>
      channel(api, secret, { params, encryptor: { encrypt() {} } as never }),
    ).toThrow(missing);
    for (const source of [plain, { path: "/rooms/:room" }])
      expect(() =>
        channel(api, source as typeof plain, { params, encryptor }),
      ).toThrow(
        'channel("/rooms/:room"): got an encryptor, and the channel is not encrypted: declare it with encrypted: true',
      );
    expect(native).not.toHaveBeenCalled();
    expect(sockets).toEqual([]);
  });

  it("opens the encryptor's socket, and sends what waited on the one that opens", async () => {
    const { api, logged, native } = setUp();
    const { encryptor, sockets } = fakeEncryptor();
    const room = channel(api, secret, { params, encryptor, reconnect });
    cleanup.push(() => room.close());
    room.send("say", { text: "1" });
    await until(() => sockets.length === 1);
    expect([sockets[0].url, sockets[0].protocols]).toEqual([
      "ws://api.test/rooms/a",
      [],
    ]);
    expect(sockets[0].sent).toEqual([]);
    sockets[0].end(4700, "ENCRYPTION_FAILED");
    await until(() => sockets.length === 2);
    room.send("say", { text: "2" });
    expect(sockets[1].sent).toEqual([]); // it has not accepted the hello yet
    sockets[1].open();
    await until(() => sockets[1].sent.length === 2);
    // Plain here: the socket encrypts them.
    expect(sockets[1].sent).toEqual([
      '{"type":"say","data":{"text":"1"}}',
      '{"type":"say","data":{"text":"2"}}',
    ]);
    expect(sockets[0].sent).toEqual([]);
    expect(logged).toEqual([
      "/rooms/:room: the encrypted connection was closed (ENCRYPTION_FAILED)",
    ]);
    expect(native).not.toHaveBeenCalled();
  });

  it("tries again when what it needs cannot be loaded", async () => {
    const { api, logged } = setUp();
    let loads = 0;
    const { encryptor, sockets } = fakeEncryptor(async () => {
      if (++loads === 1) throw new Error("no such chunk");
    });
    const room = channel(api, secret, { params, encryptor, reconnect });
    cleanup.push(() => room.close());
    await until(() => sockets.length === 1);
    expect(loads).toBe(2);
    expect(logged.join()).toContain("no such chunk");
    const ended = channel(api, secret, {
      params: { room: "b" },
      encryptor: fakeEncryptor(() => Promise.reject(new Error("down")))
        .encryptor,
      reconnect: false,
    });
    await until(() => ended.state === "closed");
  });

  it("opens nothing once it is closed, and a refused hello is for good", async () => {
    const { api } = setUp();
    const { encryptor, sockets } = fakeEncryptor();
    channel(api, secret, { params, encryptor }).close();
    await Bun.sleep(10);
    expect(sockets).toEqual([]);
    const room = channel(api, secret, { params, encryptor, reconnect });
    await until(() => sockets.length === 1);
    sockets[0].end(1008, "UNKNOWN_KEY");
    expect(room.state).toBe("closed");
    await Bun.sleep(10);
    expect(sockets).toHaveLength(1);
  });

  it("refuses a message while more than 64 MiB wait", async () => {
    const { api } = setUp();
    const { encryptor, sockets } = fakeEncryptor();
    const room = channel(api, secret, { params, encryptor });
    cleanup.push(() => room.close());
    await until(() => sockets.length === 1);
    sockets[0].open();
    sockets[0].bufferedAmount = 64 * 1024 * 1024;
    room.send("say", { text: "1" });
    sockets[0].bufferedAmount++;
    expect(() => room.send("say", { text: "2" })).toThrow(
      "more than 64 MiB wait to be encrypted and sent: use sendWhenReady()",
    );
    expect(sockets[0].sent).toHaveLength(1);
  });

  it("refuses what cannot be encrypted before it waits, and loses nothing else", async () => {
    const { api } = setUp();
    const { encryptor, sockets } = fakeEncryptor();
    const blob = new Blob(["secret"]);
    const room = channel(api, secret, {
      params,
      encryptor,
      reconnect,
      validate: false, // so that send() throws at once
      codec: {
        encode: ({ id, data }) =>
          (data as { text: string }).text === "blob"
            ? (blob as never)
            : `${id ?? ""}:${(data as { text: string }).text}`,
        decode: () => undefined,
      },
    });
    cleanup.push(() => room.close());
    const refused = "an encrypted channel sends text or bytes";
    const tryAll = async () => {
      expect(() => room.send("say", { text: "blob" })).toThrow(refused);
      await expect(
        room.request("say", { text: "blob" }, { retry: true }),
      ).rejects.toThrow(refused);
    };
    await tryAll(); // connecting
    const kept = room.request("say", { text: "asked" }, { retry: true });
    kept.catch(() => {});
    room.send("say", { text: "sent" });
    await until(() => sockets.length === 1);
    sockets[0].open();
    await until(() => sockets[0].sent.length === 2);
    await tryAll(); // open
    sockets[0].end(4700, "ENCRYPTION_FAILED");
    await tryAll(); // between two
    await until(() => sockets.length === 2);
    sockets[1].open();
    await until(() => sockets[1].sent.length === 1);
    expect(sockets.map(({ sent }) => sent)).toEqual([
      [expect.stringMatching(/:asked$/), ":sent"],
      [expect.stringMatching(/:asked$/)],
    ]);
  });

  it("shares a socket with the same encryptor only", async () => {
    const { api } = setUp();
    const [one, two] = [fakeEncryptor(), fakeEncryptor()];
    for (const { encryptor } of [one, one, two])
      cleanup.push(channel(api, secret, { params, encryptor }).close);
    await until(() => two.sockets.length === 1);
    expect(one.sockets).toHaveLength(1);
  });
});

describe("what does not encrypt", () => {
  it("typedDataChannel() refuses a contract that asks for it", () => {
    const dc = { readyState: "open" } as never;
    expect(() => typedDataChannel(dc, secret, { side: "client" })).toThrow(
      "typedDataChannel(): the contract says encrypted: true, which only channel() does",
    );
  });

  it("a generated descriptor says that its channel is encrypted", () => {
    const openapi = {
      openapi: "3.1.0",
      info: { title: "t", version: "1" },
      paths: {},
    };
    const generated = (marker: object) =>
      generateRoutes(openapi, {
        asyncapi: {
          asyncapi: "3.0.0",
          info: { title: "t", version: "1" },
          channels: {
            c: {
              address: "/c",
              messages: {
                say: {
                  payload: {
                    type: "object",
                    properties: { type: { const: "say" } },
                  },
                },
              },
              ...marker,
            },
          },
          operations: {
            o: {
              action: "receive",
              channel: { $ref: "#/channels/c" },
              messages: [{ $ref: "#/channels/c/messages/say" }],
            },
          },
        },
      }).code;
    expect(generated({ "x-bunnery-encryption": true })).toContain(
      "encrypted: true",
    );
    // A value of a later version must not make a client that sends plain text.
    expect(generated({ "x-bunnery-encryption": { version: 2 } })).toContain(
      "encrypted: true",
    );
    expect(generated({})).not.toContain("encrypted");
    expect(generated({ "x-bunnery-encryption": false })).not.toContain(
      "encrypted",
    );
  });
});

describe("onExchange", () => {
  /** A received message's event, as the socket gives it. */
  const frame = (data: string | ArrayBuffer) => ({ data }) as never;

  it("is told each message, sent once it is handed to the socket and received before it is handled", async () => {
    const { api } = setUp();
    const { encryptor, sockets } = fakeEncryptor();
    const told: ChannelExchange[] = [];
    const heard: string[] = [];
    const room = channel(api, secret, {
      params,
      encryptor,
      reconnect,
      onExchange: (exchange) => {
        told.push(exchange);
        heard.push(`told ${exchange.direction}`);
      },
    });
    cleanup.push(() => room.close());
    room.on("said", ({ text }) => void heard.push(`handled ${text}`));
    room.send("say", { text: "waits" });
    await until(() => sockets.length === 1);
    // Waiting in the buffer is not sent.
    expect(told).toEqual([]);
    sockets[0].open();
    await until(() => sockets[0].sent.length === 1);
    room.send("say", { text: "now" });
    sockets[0].onmessage!(frame('{"type":"said","data":{"text":"hi"}}'));
    await until(() => heard.includes("handled hi"));
    expect(told).toEqual([
      { direction: "send", data: '{"type":"say","data":{"text":"waits"}}' },
      { direction: "send", data: '{"type":"say","data":{"text":"now"}}' },
      { direction: "receive", data: '{"type":"said","data":{"text":"hi"}}' },
    ]);
    expect(heard.indexOf("told receive")).toBeLessThan(
      heard.indexOf("handled hi"),
    );
    // What it was told is what the socket got.
    expect(
      told.flatMap(({ direction, data }): unknown[] =>
        direction === "send" ? [data] : [],
      ),
    ).toEqual(sockets[0].sent);
  });

  it("is given a copy of bytes that arrive", async () => {
    const { api } = setUp();
    const { encryptor, sockets } = fakeEncryptor();
    const told: ChannelExchange[] = [];
    const room = channel(api, secret, {
      params,
      encryptor,
      reconnect,
      codec: {
        encode: (message) => JSON.stringify(message),
        decode: (data) =>
          typeof data === "string"
            ? undefined
            : { type: "said", data: { text: String(new Uint8Array(data)[0]) } },
      },
      onExchange: (exchange) => {
        told.push(exchange);
        // Changing its copy changes nothing the codec reads.
        new Uint8Array(exchange.data as ArrayBuffer)[0] = 99;
      },
    });
    cleanup.push(() => room.close());
    const texts: string[] = [];
    room.on("said", ({ text }) => void texts.push(text));
    await until(() => sockets.length === 1);
    sockets[0].open();
    const bytes = new Uint8Array([7]).buffer;
    sockets[0].onmessage!(frame(bytes));
    await until(() => texts.length === 1);
    expect(texts).toEqual(["7"]);
    expect(told[0].data).not.toBe(bytes);
    expect(new Uint8Array(bytes)[0]).toBe(7);
  });

  it("tells each channel() call that shares the connection, and changes nothing sent", async () => {
    const { api } = setUp();
    const { encryptor, sockets } = fakeEncryptor();
    const first: string[] = [];
    const second: string[] = [];
    const a = channel(api, secret, {
      params,
      encryptor,
      reconnect,
      onExchange: ({ direction }) => void first.push(direction),
    });
    const b = channel(api, secret, {
      params,
      encryptor,
      reconnect,
      onExchange: ({ direction }) => void second.push(direction),
    });
    const c = channel(api, secret, { params, encryptor, reconnect });
    cleanup.push(
      () => a.close(),
      () => b.close(),
      () => c.close(),
    );
    await until(() => sockets.length === 1);
    sockets[0].open();
    c.send("say", { text: "from c" });
    await until(() => sockets[0].sent.length === 1);
    expect(first).toEqual(["send"]);
    expect(second).toEqual(["send"]);
    expect(sockets[0].sent).toEqual([
      '{"type":"say","data":{"text":"from c"}}',
    ]);
  });

  it("logs what it throws, or rejects with, and the channel goes on", async () => {
    const { api, logged } = setUp();
    const { encryptor, sockets } = fakeEncryptor();
    let calls = 0;
    const room = channel(api, secret, {
      params,
      encryptor,
      reconnect,
      onExchange: () => {
        if (++calls === 1) throw new Error("hook broke");
        return Promise.reject(new Error("hook broke later"));
      },
    });
    cleanup.push(() => room.close());
    const texts: string[] = [];
    room.on("said", ({ text }) => void texts.push(text));
    await until(() => sockets.length === 1);
    sockets[0].open();
    room.send("say", { text: "out" });
    sockets[0].onmessage!(frame('{"type":"said","data":{"text":"in"}}'));
    await until(() => texts.length === 1 && logged.length === 2);
    expect(sockets[0].sent).toEqual(['{"type":"say","data":{"text":"out"}}']);
    expect(logged).toEqual([
      "/rooms/:room: onExchange threw Error: hook broke",
      "/rooms/:room: onExchange threw Error: hook broke later",
    ]);
  });

  it("works on a channel that is not encrypted", async () => {
    const { api, native } = setUp();
    const opened: FakeSocket[] = [];
    native.mockImplementation(((url: string) => {
      const socket = new FakeSocket(url, []);
      opened.push(socket);
      return socket;
    }) as never);
    const told: ChannelExchange[] = [];
    const room = channel(api, plain, {
      params,
      reconnect,
      onExchange: (exchange) => void told.push(exchange),
    });
    cleanup.push(() => room.close());
    await until(() => opened.length === 1);
    opened[0].open();
    room.send("say", { text: "plain" });
    await until(() => told.length === 1);
    expect(told).toEqual([
      { direction: "send", data: '{"type":"say","data":{"text":"plain"}}' },
    ]);
  });
});
