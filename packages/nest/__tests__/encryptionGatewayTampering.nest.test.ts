/**
 * Somebody between an encrypted gateway and its client, who can read, change,
 * drop, repeat, reflect and add messages. The gateway's handlers and the
 * client hear each other's messages in order, up to the first that is not the
 * next one, where the connection ends. The test of a proxy that leaves the
 * traffic alone is the control of all the others, and each says that it did
 * something to the wire.
 *
 * `reflect-metadata` is imported last per the import-sort rule.
 */
import {
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from "@nestjs/websockets";
import { afterEach, describe, expect, it } from "bun:test";
import { Encrypted, EncryptionModule } from "../lib/encryption";
import { KEYS } from "./encryptionFixtures";
import {
  connect,
  endAll,
  later,
  relay,
  serve,
  until,
} from "./encryptionGatewayFixtures";
import "reflect-metadata";

/** What the gateway heard. */
const heard: unknown[] = [];
afterEach(async () => {
  await endAll();
  heard.length = 0;
});

@WebSocketGateway({ path: "/tell" })
@Encrypted()
class TellGateway {
  handleConnection() {
    heard.push("connected");
  }

  @SubscribeMessage("tell")
  tell(@MessageBody() text: unknown) {
    heard.push(text);
    return { event: "heard", data: text };
  }
}

type Change = ReturnType<typeof relay>["change"];
type Frame = string | Uint8Array;

/** One event, in plain text. */
const packet = (event: string, data: unknown) =>
  JSON.stringify({ type: 2, namespace: "/", data: [event, data] });

/** Sends five messages, each answered, and waits for all of it or the end. */
async function exchange(change: Change) {
  const { port } = await serve([TellGateway]);
  const proxy = relay(port);
  proxy.change = change;
  const client = await connect(proxy.port, "/tell");
  for (let at = 1; at <= 5; at++) client.say("tell", at);
  await until(
    () =>
      proxy.closes.length > 0 ||
      (heard.length === 6 && client.got.length === 5),
  );
  // Anything wrongly delivered late would show.
  await Bun.sleep(20);
  return {
    server: heard.slice(1).join(""),
    client: client.got
      .map((each) => (each as { data: unknown[] }).data[1])
      .join(""),
    close: proxy.closes[0],
  };
}

/** `data` with one byte changed. */
function changed(data: Frame): Uint8Array {
  const bytes = new Uint8Array(data as Uint8Array);
  bytes[0] ^= 1;
  return bytes;
}

describe("a message on the way", () => {
  it("that nobody touches arrives: the control", async () => {
    expect(await exchange(({ data }) => [data])).toEqual({
      server: "12345",
      client: "12345",
      close: undefined as never,
    });
  });

  // Message 0 of each direction is the handshake, and 3 the third of five.
  const attacks: Record<string, (data: Frame) => Frame[]> = {
    changed: (data) => [changed(data)],
    dropped: () => [],
    "sent twice": (data) => [data, data],
    emptied: () => [new Uint8Array()],
    "replaced by plain text": () => [packet("tell", "X")],
    "behind one in plain text": (data) => [packet("heard", "X"), data],
  };
  for (const to of ["server", "client"] as const) {
    it.each(Object.keys(attacks))(`%s, to the ${to}: refused`, async (name) => {
      let attacked = 0;
      const seen = await exchange((message, index) => {
        if (message.to !== to || index !== 3) return [message.data];
        attacked++;
        return attacks[name](message.data);
      });
      expect(attacked).toBe(1);
      // With a copy, the message itself is the last that is heard.
      expect(seen[to]).toBe(name === "sent twice" ? "123" : "12");
      expect(seen.close).toEqual({
        by: to,
        code: 4700,
        reason: "ENCRYPTION_FAILED",
      });
    });

    it(`sent back to the ${to}, who wrote it: refused`, async () => {
      // Frame `n` of one side in the place of frame `n` of the other. The
      // server's first is in its answer, so its numbers are one ahead.
      const own = to === "server" ? 1 : 3;
      let copy: Frame | undefined;
      let turn = false;
      const seen = await exchange(({ to: way, data }, index, inject) => {
        if (way === to && index >= 2) return [];
        if (way === to && index === 1) turn = true;
        if (way !== to && index === own) copy = data;
        if (turn && copy !== undefined) {
          const reflected = copy;
          turn = false;
          setTimeout(() => inject({ to, data: reflected }), 5);
        }
        return [data];
      });
      expect(copy).toBeDefined();
      expect(seen[to]).toBe("1");
      expect(seen.close).toMatchObject({
        by: to,
        reason: "ENCRYPTION_FAILED",
      });
    });
  }
});

describe("a hello on the way", () => {
  it("that is changed opens nothing, and handleConnection does not run", async () => {
    const { port } = await serve([TellGateway]);
    const proxy = relay(port);
    proxy.change = ({ to, data }, index) =>
      to === "server" && index === 0 ? [changed(data)] : [data];
    const client = await connect(proxy.port, "/tell");
    expect(await client.closed).toEqual([1008, "MALFORMED"]);
    proxy.change = ({ data }) => [data]; // control
    await connect(proxy.port, "/tell");
    expect(heard).toEqual(["connected"]);
  });

  it("copied to another connection gives nothing but a handleConnection", async () => {
    const { port } = await serve([TellGateway]);
    const proxy = relay(port);
    const client = await connect(proxy.port, "/tell");
    client.say("tell", "pay");
    await client.next();
    expect(heard.splice(0)).toEqual(["connected", "pay"]);
    const recorded = proxy.wire.filter(({ to }) => to === "server");
    const his = await connect(port, "/tell", { publicKey: null });
    his.send(recorded[0].data);
    await his.next();
    his.send(recorded[1].data);
    expect(await his.closed).toEqual([4700, "ENCRYPTION_FAILED"]);
    expect(heard).toEqual(["connected"]);
    expect(his.got).toHaveLength(1);
  });

  it("followed by a message before its answer is refused, and nothing runs", async () => {
    const first = await serve([TellGateway]);
    const proxy = relay(first.port);
    const { next, say } = await connect(proxy.port, "/tell");
    say("tell", "x");
    await next(); // control
    expect(heard.splice(0)).toEqual(["connected", "x"]);
    const hello = proxy.wire[0].data;
    for (const second of [hello, packet("tell", "X")]) {
      // Keys that take a while, so that it comes before the answer.
      const { port } = await serve([TellGateway], {
        encryption: EncryptionModule.forRoot({
          keys: async () => {
            await Bun.sleep(30);
            return KEYS.privateKey;
          },
        }),
      });
      const client = await connect(port, "/tell", { publicKey: null });
      client.send(hello);
      client.send(second);
      expect((await client.closed)[0]).toBe(1008);
      await Bun.sleep(40);
      expect(client.got).toEqual([]);
    }
    expect(heard).toEqual([]);
  });
});

describe("an answer on the way", () => {
  it("in plain text, or of somebody without the key, opens nothing", async () => {
    const { port } = await serve([TellGateway]);
    const before = relay(port);
    await connect(before.port, "/tell");
    const older = before.wire.find(({ to }) => to === "client")!.data;
    for (const answer of [packet("heard", "X"), older]) {
      const proxy = relay(port);
      proxy.change = ({ to, data }, index) =>
        to === "client" && index === 0 ? [answer] : [data];
      const client = await connect(proxy.port, "/tell");
      await until(() => proxy.closes.length > 0);
      expect(proxy.closes[0]).toMatchObject({ by: "client", code: 4700 });
      expect(client.got).toEqual([]);
      expect(proxy.wire.filter(({ to }) => to === "server")).toHaveLength(1);
    }
  });
});

describe("a server without a key", () => {
  it("is told nothing, and what it says is not heard", async () => {
    const frames: Frame[] = [];
    const server = Bun.serve({
      port: 0,
      fetch: (request, self) =>
        self.upgrade(request) ? undefined : new Response(),
      websocket: {
        message: (ws, frame) => {
          frames.push(frame);
          ws.send(packet("heard", "X"));
        },
      },
    });
    later(() => server.stop(true));
    const client = await connect(server.port!, "/tell");
    client.say("tell", "pay");
    expect(await client.closed).toEqual([4700, "ENCRYPTION_FAILED"]);
    expect(client.got).toEqual([]);
    expect(frames).toHaveLength(1);
    expect(String(frames[0])).not.toContain("/tell");
  });
});
