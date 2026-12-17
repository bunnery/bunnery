/**
 * The server's side of encrypted connections, on sockets that only write down
 * what is done to them: what happens when a socket closes, or Bun drops a
 * frame, at a moment no real client can be made to hit. An encrypted channel
 * (`channelEncrypted.test.ts`) and the gateways of @bunnery/nest run on it.
 */
import { Buffer } from "node:buffer";
import type {
  ChannelSession,
  SecureSocketsOptions,
} from "../lib/utils/secureSockets";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { defineChannel, channelContract } from "../lib/index";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { secureSockets } from "../lib/utils/secureSockets";
import { z } from "zod";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const end of cleanup.splice(0).reverse()) await end();
});

const bytes = (text: string) => Buffer.from(text);

/** What a session of these tests is: nothing is encrypted, so that it can be read. */
const session: ChannelSession = {
  answer: bytes("answer"),
  seal: (message) => bytes(`sealed ${String(message)}`),
  open: (frame) => {
    if (!(frame instanceof Uint8Array)) throw new TypeError("not bytes");
    return `opened ${Buffer.from(frame).toString()}`;
  },
};

/** One set of connections, with what it did. `status` is what Bun answers a send. */
function sockets(options: Partial<SecureSocketsOptions> = {}) {
  const done: string[] = [];
  let status = 7;
  const secure = secureSockets({
    encryption: () => ({
      decryptor: { "~channel": () => Promise.resolve(session) },
    }),
    subprotocol: () => undefined,
    failed: (error) => done.push(`failed ${(error as Error).message}`),
    accepted: () => done.push("accepted"),
    raw: {
      send: (_, frame) => {
        done.push(`send ${Buffer.from(frame).toString()}`);
        return status;
      },
      close: (_, code, reason) => done.push(`close ${code} ${reason}`),
    },
    ...options,
  });
  const connect = () => {
    const ws = {
      data: { path: "/a", search: "", port: 1 },
      isSubscribed: () => true,
    } as never;
    secure.begin(ws);
    cleanup.push(() => secure.end(ws));
    return ws;
  };
  /** Connects one whose hello is accepted. */
  const accepted = async () => {
    const ws = connect();
    secure.open(ws, bytes("hello"));
    await secure.ready(ws);
    done.splice(0);
    return ws;
  };
  const answer = (next: number) => void (status = next);
  return { secure, done, connect, accepted, answer };
}

describe("a connection that ends", () => {
  it("while its hello is being opened is sent nothing, and is not accepted", async () => {
    const opening = Promise.withResolvers<ChannelSession>();
    const { secure, done, connect } = sockets({
      encryption: () => ({
        decryptor: { "~channel": () => opening.promise },
      }),
    });
    const ws = connect();
    secure.open(ws, bytes("hello"));
    secure.end(ws);
    opening.resolve(session);
    expect(await secure.ready(ws)).toBe(false);
    await Bun.sleep(1);
    expect(done).toEqual([]);
  });

  it("is neither read nor written to afterwards", async () => {
    const { secure, done, accepted } = sockets();
    const ws = await accepted();
    secure.close(ws, 4000);
    expect(secure.open(ws, bytes("late"))).toBeUndefined();
    expect(secure.transmit(ws, "late")).toBe(0);
    expect(secure.publish({ port: 1, upgrade: 0 } as never, "t", "x")).toBe(0);
    expect(done).toEqual(["close 4000 undefined"]);
  });

  it("has no time limit left once its hello is accepted", async () => {
    const cleared = spyOn(globalThis, "clearTimeout");
    cleanup.push(() => cleared.mockRestore());
    const { accepted } = sockets();
    await accepted();
    expect(cleared).toHaveBeenCalledTimes(1);
  });
});

describe("what Bun answers a send", () => {
  it("a dropped answer closes the socket, which is not accepted", async () => {
    const { secure, done, connect, answer } = sockets();
    answer(0);
    const ws = connect();
    secure.open(ws, bytes("hello"));
    expect(await secure.ready(ws)).toBe(false);
    expect(done).toEqual(["send answer", "close 4700 FRAME_DROPPED"]);
  });

  it("publishing says when a subscriber is behind, and else how much was sent", async () => {
    const { secure, accepted, answer } = sockets();
    await accepted();
    await accepted();
    const server = { port: 1, upgrade: 0 } as never;
    expect(secure.publish(server, "t", "x")).toBe(14);
    answer(-1);
    expect(secure.publish(server, "t", "x")).toBe(-1);
  });
});

describe("frames as another binaryType hands them over", () => {
  const buffer = (text: string) => new Uint8Array(bytes(text)).buffer;

  it("are opened, the hello too", async () => {
    const { secure, connect, done } = sockets();
    const ws = connect();
    secure.open(ws, buffer("hello"));
    expect(await secure.ready(ws)).toBe(true);
    expect(secure.open(ws, buffer("hi"))).toBe("opened hi");
    expect(secure.open(ws, new Uint8Array(buffer("ho")))).toBe("opened ho");
    expect(done).toEqual(["send answer", "accepted"]);
  });

  it("on a channel as well", async () => {
    const channel = defineChannel(
      channelContract({
        path: "/a",
        receives: { say: z.object({ text: z.string() }) },
        sends: {},
        encrypted: true,
      }),
    );
    const adapter = new BunHttpAdapter(0);
    adapter.webSocketAdapter.on("open", (ws) => {
      ws.binaryType = "arraybuffer";
    });
    const heard: string[] = [];
    const plain: ChannelSession = {
      ...session,
      open: (frame) => Buffer.from(frame).toString(),
    };
    adapter.ws(
      channel.path,
      channel.handler(
        { say: (_, { text }) => void heard.push(text) },
        { decryptor: { "~channel": () => Promise.resolve(plain) } },
      ),
    );
    const { port } = await adapter.listen(0);
    cleanup.push(() => adapter.close());
    const socket = new WebSocket(`ws://127.0.0.1:${port}/a`);
    const ended = new Promise((resolve) => {
      socket.onclose = ({ code }) => resolve(`closed ${code}`);
    });
    socket.onopen = () => socket.send(bytes("hello"));
    await Promise.race([
      ended,
      new Promise((resolve) => (socket.onmessage = resolve)),
    ]);
    socket.send(bytes(JSON.stringify({ type: "say", data: { text: "hi" } })));
    const result = await Promise.race([
      ended,
      (async () => {
        while (heard.length === 0) await Bun.sleep(2);
        return heard;
      })(),
    ]);
    socket.close();
    expect(result).toEqual(["hi"]);
  });
});

describe("the server's own failures", () => {
  it("that are new each time are reported now and then, not for every hello", async () => {
    let now = 1_000;
    const clock = spyOn(performance, "now").mockImplementation(() => now);
    cleanup.push(() => clock.mockRestore());
    let count = 0;
    const { secure, done, connect } = sockets({
      encryption: () => ({
        decryptor: { "~channel": () => Promise.resolve(session) },
        path: () => {
          throw new Error(`failure ${++count}`);
        },
      }),
    });
    const hello = async () => {
      const ws = connect();
      secure.open(ws, bytes("hello"));
      expect(await secure.ready(ws)).toBe(false);
    };
    const reports = () => done.filter((line) => line.startsWith("failed"));
    for (let i = 0; i < 5; i++) await hello();
    expect(reports()).toEqual(["failed failure 1"]);
    now += 10_000;
    for (let i = 0; i < 5; i++) await hello();
    expect(reports()).toEqual(["failed failure 1", "failed failure 6"]);
    // Every one of them was closed all the same.
    expect(done.filter((line) => line.startsWith("close 1011"))).toHaveLength(
      10,
    );
  });
});
