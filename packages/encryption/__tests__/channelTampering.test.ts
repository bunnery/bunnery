/**
 * Somebody between the two sides of an encrypted channel, who can read,
 * change, drop, move, repeat and add WebSocket messages. Whatever he does,
 * neither side hears anything but the other side's messages, in order,
 * from the first on: the connection is closed at the first frame that is
 * not the next one. Each attack runs through the proxy that leaves the
 * traffic alone in the first test, which is their control, and each says
 * what it did to the wire, so that one that did nothing fails.
 */
import type { openChannelSocket } from "../lib/channel";
import type { Wire } from "./channelHelpers";
import { Buffer } from "node:buffer";
import { channel } from "@bunnery/client/channel";
import { afterEach, describe, expect, it } from "bun:test";
import { createEncryptor } from "../lib";
import { joinContent } from "../lib/format";
import { createDecryptor } from "../lib/server";
import { api, keys, proxyTo, secret, serve, until } from "./channelHelpers";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const end of cleanup.splice(0).reverse()) await end();
});

type Change = ReturnType<typeof proxyTo>["change"];

/** A served channel and a client that does not reconnect, with the proxy between. */
async function setUp(
  change?: Change,
  reconnect = false,
  decryptor?: ReturnType<typeof createDecryptor>,
) {
  const served = await serve(secret, { decryptor });
  cleanup.push(served.stop);
  const proxy = proxyTo(served.port);
  cleanup.push(proxy.stop);
  if (change !== undefined) proxy.change = change;
  const room = channel(api(proxy.port).client, secret, {
    params: { room: "lobby" },
    encryptor: createEncryptor({ publicKeys: keys.publicKey }),
    reconnect: reconnect ? { initialMs: 5, maxMs: 20 } : false,
  });
  cleanup.push(() => room.close());
  const news: string[] = [];
  room.on("news", ({ text }) => void news.push(text));
  return { served, proxy, room, news };
}

/** What seals any content, as the encryptor for `publicKeys` does. */
const sealOf = (publicKeys: string) =>
  (
    createEncryptor({ publicKeys }) as unknown as {
      "~seal": Parameters<typeof openChannelSocket>[0];
    }
  )["~seal"];

/** One byte of `data` changed, at `at` from the start, or from the end. */
function flip(data: Wire["data"], at: number): Uint8Array {
  const bytes = new Uint8Array(data as Uint8Array);
  bytes[at < 0 ? bytes.length + at : at] ^= 1;
  return bytes;
}

/**
 * Sends five messages, each answered by one, and waits for the end: what
 * both sides heard, and how the connection ended.
 */
async function exchange(change: Change) {
  const { served, proxy, room, news } = await setUp(change);
  const sent = ["1", "2", "3", "4", "5"];
  for (const text of sent) room.send("tell", { text });
  await until(
    () =>
      proxy.closes.length > 0 ||
      (news.length === sent.length && served.heard.length === sent.length),
  );
  // Anything wrongly delivered late would show.
  await Bun.sleep(20);
  return {
    heard: served.heard.join(""),
    news: news.map((text) => text.replace("heard ", "")).join(""),
    close: proxy.closes[0],
  };
}

describe("a frame on the way", () => {
  it("that nobody touches arrives: the control", async () => {
    expect(await exchange(({ data }) => [data])).toEqual({
      heard: "12345",
      news: "12345",
      close: undefined,
    } as never);
  });

  // In both directions, message 0 is the handshake and message 3 the third
  // of the five.
  const attacks: Record<string, () => Change> = {
    "its first byte changed":
      () =>
      ({ data }) => [flip(data, 0)],
    "its tag changed":
      () =>
      ({ data }) => [flip(data, -1)],
    "cut short by a byte":
      () =>
      ({ data }) => [data.slice(0, -1)],
    "cut to nothing but a tag":
      () =>
      ({ data }) => [data.slice(0, 16)],
    emptied: () => () => [new Uint8Array()],
    "a byte longer":
      () =>
      ({ data }) => [Buffer.concat([data as Uint8Array, new Uint8Array(1)])],
    dropped: () => () => [],
    "sent twice":
      () =>
      ({ data }) => [data, data],
    "sent as text":
      () =>
      ({ data }) => [Buffer.from(data as Uint8Array).toString("latin1")],
    "replaced by plain text": () => () => [
      '{"type":"tell","data":{"text":"X"}}',
    ],
    "a plain frame in front":
      () =>
      ({ data }) => ['{"type":"news","data":{"text":"X"}}', data],
    "split in two":
      () =>
      ({ data }) => [data.slice(0, 20), data.slice(20)],
  };
  for (const to of ["server", "client"] as const) {
    describe(`to the ${to}`, () => {
      it.each(Object.keys(attacks))("%s: refused", async (name) => {
        const attack = attacks[name]();
        let attacked = 0;
        const { heard, news, close } = await exchange(
          (message, index, inject) => {
            if (message.to !== to || index !== 3) return [message.data];
            attacked++;
            return attack(message, index, inject);
          },
        );
        expect(attacked).toBe(1);
        // What came before it arrived, and nothing from it on: in the case of
        // a copy, the frame itself is the last.
        const before = name === "sent twice" ? "123" : "12";
        if (to === "server") expect(heard).toBe(before);
        else expect(news).toBe(before);
        expect(close).toEqual({
          by: to,
          code: 4700,
          reason: "ENCRYPTION_FAILED",
        });
      });

      it("swapped with the next: refused", async () => {
        let held: Wire["data"] | undefined;
        const { heard, news, close } = await exchange(
          ({ to: way, data }, index) => {
            if (way !== to) return [data];
            if (index === 3) {
              held = data;
              return [];
            }
            return index === 4 ? [data, held!] : [data];
          },
        );
        expect(to === "server" ? heard : news).toBe("12");
        expect(close).toMatchObject({ by: to, reason: "ENCRYPTION_FAILED" });
      });

      it("sent again later: refused", async () => {
        let first: Wire["data"] | undefined;
        const { heard, news, close } = await exchange(
          ({ to: way, data }, index) => {
            if (way !== to) return [data];
            if (index === 1) first = data;
            return index === 4 ? [first!] : [data];
          },
        );
        expect(to === "server" ? heard : news).toBe("123");
        expect(close).toMatchObject({ by: to, reason: "ENCRYPTION_FAILED" });
      });

      it("sent back to who wrote it, as the very number it has: refused", async () => {
        // Frame `n` of one side in the place of frame `n` of the other. The
        // server's first frame is its answer, so its numbers are one ahead.
        const own = to === "server" ? 1 : 3;
        let copy: Wire["data"] | undefined;
        let atTurn = false;
        const { heard, news, close } = await exchange(
          ({ to: way, data }, index, inject) => {
            if (way === to && index >= 2) return [];
            if (way === to && index === 1) atTurn = true;
            if (way !== to && index === own) copy = data;
            if (atTurn && copy !== undefined) {
              const reflected = copy;
              atTurn = false;
              // After the frame this one follows.
              setTimeout(() => inject({ to, data: reflected }), 5);
            }
            return [data];
          },
        );
        expect(copy).toBeDefined();
        expect(to === "server" ? heard : news).toBe("1");
        expect(close).toEqual({
          by: to,
          code: 4700,
          reason: "ENCRYPTION_FAILED",
        });
      });
    });
  }

  it("of another connection of the same client: refused", async () => {
    const frames: Wire["data"][] = [];
    let connection = 0;
    const { proxy, room, served } = await setUp(({ to, data }, index) => {
      if (to !== "server" || index === 0) return [data];
      frames.push(data);
      // The first connection's first message, in the same place of the second.
      return connection === 1 && index === 1 ? [frames[0]] : [data];
    }, true);
    await room.request("say", { text: "first" });
    connection = 1;
    proxy.cut();
    await until(() => room.state !== "open");
    const { closes } = proxy;
    closes.length = 0;
    room.send("tell", { text: "second" });
    await until(() => closes.length > 0);
    expect(closes[0]).toMatchObject({ reason: "ENCRYPTION_FAILED" });
    expect(served.heard).toEqual(["first"]);
  });
});

describe("a hello on the way", () => {
  it.each([0, 2, 3, 5, 40, -20, -1])(
    "with byte %p changed opens nothing",
    async (at) => {
      const { served, proxy, room } = await setUp(({ to, data }, index) =>
        to === "server" && index === 0 ? [flip(data, at)] : [data],
      );
      await expect(room.request("say", { text: "X" })).rejects.toBeDefined();
      expect(proxy.closes[0]).toMatchObject({ by: "server", code: 1008 });
      expect(["MALFORMED", "UNKNOWN_KEY", "DECRYPTION_FAILED"]).toContain(
        proxy.closes[0].reason,
      );
      expect(served.heard).toEqual([]);
    },
  );

  it.each([
    ["path", (target: string) => target.replace("lobby", "admin")],
    ["query", (target: string) => `${target}?role=admin`],
  ])("to another %s is refused", async (_name, rewrite) => {
    const { proxy, room, served } = await setUp();
    expect(await room.request("say", { text: "a" })).toEqual({ text: "A" }); // control
    proxy.rewrite = rewrite;
    const other = channel(api(proxy.port).client, secret, {
      params: { room: "lobby" },
      encryptor: createEncryptor({ publicKeys: keys.publicKey }),
    });
    cleanup.push(() => other.close());
    await expect(other.request("say", { text: "X" })).rejects.toMatchObject({
      code: 1008,
      reason: "WRONG_ROUTE",
    });
    expect(served.heard).toEqual(["a"]);
  });

  it("copied to a connection of his own gives him nothing", async () => {
    const { served, proxy, room, news } = await setUp();
    room.send("join", { topic: "all" });
    await until(() => news.length === 1);
    room.send("tell", { text: "pay" });
    await until(() => news.length === 2);
    const recorded = proxy.wire
      .filter(({ to }) => to === "server")
      .map(({ data }) => data as Uint8Array);
    served.heard.length = 0;

    const his = new WebSocket(`ws://127.0.0.1:${served.port}/rooms/lobby`);
    his.binaryType = "arraybuffer";
    const got: Uint8Array[] = [];
    his.onmessage = ({ data }) =>
      void got.push(new Uint8Array(data as ArrayBuffer));
    const end = new Promise<CloseEvent>((resolve) => {
      his.onclose = resolve;
    });
    await new Promise((resolve) => (his.onopen = resolve));
    his.send(recorded[0]);
    await until(() => got.length === 1);
    // The server took it: it cannot know. But its keys are new.
    const answer = proxy.wire.find(({ to }) => to === "client")!;
    expect(got[0].slice(0, 4)).toEqual((answer.data as Uint8Array).slice(0, 4));
    expect(got[0].slice(4)).not.toEqual((answer.data as Uint8Array).slice(4));
    // So the messages recorded with the hello are not messages here.
    for (const frame of recorded.slice(1)) his.send(frame);
    const { code, reason } = await end;
    expect([code, reason]).toEqual([4700, "ENCRYPTION_FAILED"]);
    expect(served.heard).toEqual([]);
    expect(got).toHaveLength(1);
  });

  it("followed by a message before its answer is refused", async () => {
    // One that takes a while, so that the second frame comes before the answer.
    const real = createDecryptor({ keys: keys.privateKey });
    const decryptor: typeof real = {
      ...real,
      "~channel": async (hello, address) => {
        const copy = hello.slice();
        await Bun.sleep(30);
        return real["~channel"](copy, address);
      },
    };
    const { served, proxy } = await setUp(undefined, false, decryptor);
    await until(() => proxy.wire.length === 2);
    const hello = proxy.wire[0].data as Uint8Array;
    const outcome = async (frames: (string | Uint8Array)[]) => {
      const socket = new WebSocket(`ws://127.0.0.1:${served.port}/rooms/lobby`);
      const end = new Promise<CloseEvent>((resolve) => {
        socket.onclose = resolve;
      });
      await new Promise((resolve) => (socket.onopen = resolve));
      for (const frame of frames) socket.send(frame);
      const { code, reason } = await end;
      return [code, reason];
    };
    expect(await outcome([hello, hello])).toEqual([1008, "MALFORMED"]);
    expect(await outcome(['{"type":"tell","data":{"text":"X"}}'])).toEqual([
      1008,
      "ENCRYPTION_REQUIRED",
    ]);
    expect(await outcome([new Uint8Array(70_000)])).toEqual([
      1008,
      "MALFORMED",
    ]);
    expect(served.heard).toEqual([]);
  });
});

describe("an answer on the way", () => {
  it.each([0, 3, 4, 35, 36, -1])(
    "with byte %p changed opens nothing, and nothing is sent after it",
    async (at) => {
      const { proxy, room } = await setUp(({ to, data }, index) =>
        to === "client" && index === 0 ? [flip(data, at)] : [data],
      );
      room.send("tell", { text: "X" });
      await until(() => proxy.closes.length > 0);
      expect(proxy.closes[0]).toEqual({
        by: "client",
        code: 4700,
        reason: "ENCRYPTION_FAILED",
      });
      // The hello alone.
      expect(proxy.wire.filter(({ to }) => to === "server")).toHaveLength(1);
    },
  );

  it("from somebody without the private key opens nothing", async () => {
    // He answers with an answer of the true shape, to a hello he cannot open;
    // an older answer of the true server; and plain text.
    const older: Uint8Array[] = [];
    const first = await setUp();
    expect(await first.room.request("say", { text: "a" })).toBeDefined();
    older.push(
      first.proxy.wire.find(({ to }) => to === "client")!.data as Uint8Array,
    );
    const invented = new Uint8Array(53);
    invented.set([0x42, 0x58, 1, 129]);
    for (const answer of [older[0], invented, '{"type":"news"}']) {
      const { proxy, room } = await setUp(({ to, data }, index) =>
        to === "client" && index === 0 ? [answer] : [data],
      );
      room.send("tell", { text: "X" });
      await until(() => proxy.closes.length > 0);
      expect(proxy.closes[0]).toMatchObject({ by: "client", code: 4700 });
      expect(proxy.wire.filter(({ to }) => to === "server")).toHaveLength(1);
    }
  });
});

describe("a connection that is opened again", () => {
  it("can lack a message from before: the promise is for one connection", async () => {
    let dropped = false;
    const { served, proxy, room } = await setUp(({ to, data }, index) => {
      // The hello is 0, so this is the second message.
      if (to === "server" && index === 2 && !dropped) {
        dropped = true;
        return [];
      }
      return [data];
    }, true);
    room.send("tell", { text: "1" });
    await until(() => served.heard.length === 1);
    room.send("tell", { text: "2" }); // dropped, and nothing tells yet
    await until(() => dropped);
    room.send("tell", { text: "3" }); // does not open: the end of this one
    await until(() => proxy.closes.length === 1);
    room.send("tell", { text: "that was all" });
    await until(() => served.heard.length === 2);
    expect(served.heard).toEqual(["1", "that was all"]);
  });

  it("answers what is asked with retry, and may ask the handler twice", async () => {
    let dropped = false;
    const { served, proxy, room } = await setUp(({ to, data }, index) => {
      // The answer is 0, so this is the first reply.
      if (to === "client" && index === 1 && !dropped) {
        dropped = true;
        return [];
      }
      return [data];
    }, true);
    const asked = room.request("say", { text: "pay" }, { retry: true });
    await until(() => dropped);
    proxy.cut();
    expect(await asked).toEqual({ text: "PAY" });
    expect(served.heard).toEqual(["pay", "pay"]);
  });
});

describe("one kind of message", () => {
  it("never passes for another", async () => {
    const { proxy, room } = await setUp();
    expect(await room.request("say", { text: "a" })).toBeDefined(); // control
    const hello = proxy.wire[0].data as Uint8Array<ArrayBuffer>;
    const decryptor = createDecryptor({ keys: keys.privateKey });
    // A hello is no value...
    await expect(
      decryptor.decrypt(
        hello.toBase64({ alphabet: "base64url", omitPadding: true }),
        {
          purpose: "card",
        },
      ),
    ).rejects.toMatchObject({ code: "MALFORMED" });
    // ...and a value is no hello.
    const value = await createEncryptor({
      publicKeys: keys.publicKey,
    }).encrypt({ c: "/rooms/lobby" }, { purpose: "card" });
    expect(
      await decryptor["~channel"](
        Uint8Array.fromBase64(value, { alphabet: "base64url" }),
        { path: "/rooms/lobby", query: "" },
      ),
    ).toBe("MALFORMED");
    expect(
      typeof (await decryptor["~channel"](hello, {
        path: "/rooms/lobby",
        query: "",
      })),
    ).toBe("object"); // control
  });

  it("is refused as a hello with a body, or over 64 KiB", async () => {
    const seal = sealOf(keys.publicKey);
    const decryptor = createDecryptor({ keys: keys.privateKey });
    const said = async (path: string, body = new Uint8Array(0)) => {
      const { message } = await seal(joinContent({ c: path }, body));
      const answer = await decryptor["~channel"](message, { path, query: "" });
      return { size: message.length, answer };
    };
    const { size, answer } = await said("/rooms/lobby");
    expect(typeof answer).toBe("object"); // control
    expect((await said("/rooms/lobby", new Uint8Array(1))).answer).toBe(
      "MALFORMED",
    );
    // The largest one, and one byte more.
    const room = 64 * 1024 - size;
    const longest = await said(`/rooms/lobby${"x".repeat(room)}`);
    expect([longest.size, typeof longest.answer]).toEqual([
      64 * 1024,
      "object",
    ]);
    const over = await said(`/rooms/lobby${"x".repeat(room + 1)}`);
    expect([over.size, over.answer]).toEqual([64 * 1024 + 1, "MALFORMED"]);
  });
});
