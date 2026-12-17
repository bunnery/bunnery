/**
 * `@Encrypted()` on a gateway: its whole connection is encrypted, as an
 * encrypted channel of @bunnery/common is, so the same client speaks to both.
 * What each way of writing to a client does, when `handleConnection` runs,
 * what is refused while the application starts, and who is closed.
 *
 * `reflect-metadata` is imported last per the import-sort rule.
 */
import type { Server } from "bun";
import type {
  OnGatewayConnection,
  OnGatewayDisconnect,
} from "@nestjs/websockets";
import type { BunNestWebSocketClient, WsAckFunction } from "../lib";
import type { ChannelContract } from "@bunnery/contract";
import { Buffer } from "node:buffer";
import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import { generateRoutes } from "@bunnery/client/codegen";
import {
  BunRouter,
  channelContract,
  ConfigError,
  defineChannel,
} from "@bunnery/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { createEncryptor } from "@bunnery/encryption";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { Injectable, Module, UseGuards, UseInterceptors } from "@nestjs/common";
import {
  Ack,
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WsException,
} from "@nestjs/websockets";
import { NestFactory } from "@nestjs/core";
import { Transport } from "@nestjs/microservices";
import { WsAdapter } from "@nestjs/platform-ws";
import { afterEach, describe, expect, it } from "bun:test";
import { of } from "rxjs";
import { z } from "zod";
import {
  BunHttpAdapter,
  BunWebSocketAdapter,
  Emits,
  gatewayAsyncApi,
  MessageEventTypes,
  ValidateMessage,
} from "../lib";
import { Encrypted, EncryptionModule } from "../lib/encryption";
import { failureOf, KEYS, moduleWith, start } from "./encryptionFixtures";
import {
  connect,
  endAll,
  later,
  native,
  relay,
  serve,
  until,
} from "./encryptionGatewayFixtures";
import "reflect-metadata";

type Client = BunNestWebSocketClient;

afterEach(endAll);

/** What the gateways below were told, in order. */
const events: string[] = [];
afterEach(() => void events.splice(0));

const chatEmits = { said: z.object({ text: z.string() }) } as const;

/** Every way a gateway answers. */
@WebSocketGateway({ path: "/chat" })
@Encrypted()
@Emits(chatEmits)
class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  clients: Client[] = [];

  handleConnection(client: Client) {
    events.push("connected");
    this.clients.push(client);
    client.emit("welcome", "hello");
  }

  handleDisconnect() {
    events.push("disconnected");
  }

  @SubscribeMessage("say")
  say(@MessageBody() text: string) {
    events.push(`said ${text}`);
    return { event: "said", data: { text } };
  }

  @SubscribeMessage("value")
  value(@MessageBody() text: string) {
    return text.toUpperCase();
  }

  @SubscribeMessage("many")
  many() {
    return of({ event: "one", data: 1 }, { event: "two", data: 2 });
  }

  @SubscribeMessage("acked")
  acked(@MessageBody() text: string, @Ack() ack: WsAckFunction) {
    ack(text, Buffer.from([1, 2, 3]));
  }

  @SubscribeMessage("fail")
  fail() {
    throw new WsException("refused");
  }

  @SubscribeMessage("crash")
  crash() {
    throw new Error("a secret detail");
  }

  @SubscribeMessage("checked")
  @ValidateMessage(z.object({ n: z.number() }))
  checked() {
    return { event: "fine", data: null };
  }

  @SubscribeMessage("raw")
  raw(@ConnectedSocket() client: Client) {
    return [
      client.send("text"),
      client.send(new Uint8Array([1, 2])),
      client.sendText("more"),
      client.sendBinary(new Uint8Array([3]).buffer as never),
      client.cork(() => client.send("corked")),
    ].map(Number);
  }
}

/** A gateway beside it that is not encrypted. */
@WebSocketGateway({ path: "/open" })
class OpenGateway {
  clients: Client[] = [];

  handleConnection(client: Client) {
    this.clients.push(client);
  }

  @SubscribeMessage("say")
  say(@MessageBody() text: string) {
    return { event: "said", data: { text } };
  }
}

const event = (name: string, ...data: unknown[]) => ({
  type: MessageEventTypes.EVENT,
  namespace: "/",
  data: [name, ...data],
});

describe("an encrypted gateway", () => {
  it("answers in every way a plain one does, and all of it is encrypted", async () => {
    const { port } = await serve([ChatGateway, OpenGateway]);
    const proxy = relay(port);
    const client = await connect(proxy.port, "/chat");
    expect(await client.next()).toEqual({
      ...event("welcome", "hello"),
      namespace: "/chat",
    });
    client.say("say", "hi");
    expect(await client.next()).toEqual(event("said", { text: "hi" }));
    client.say("value", "loud", 1);
    expect(await client.next()).toEqual({
      type: MessageEventTypes.ACK,
      id: 1,
      namespace: "/",
      data: ["LOUD"],
    });
    client.say("many");
    expect(await client.next()).toEqual(event("one", 1));
    expect(await client.next()).toEqual(event("two", 2));
    client.say("acked", "got it", 2);
    expect(await client.next()).toEqual({
      type: MessageEventTypes.BINARY_ACK,
      id: 2,
      namespace: "/",
      data: ["got it", "AQID"],
      binary: [1],
    });
    for (const [name, message] of [
      ["fail", "refused"],
      ["crash", "Internal server error"],
    ]) {
      client.say(name, "x", 3);
      expect(await client.next()).toMatchObject({
        data: ["exception", { status: "error", message }],
      });
    }
    client.say("checked", { n: "one" });
    expect(await client.next()).toMatchObject({ data: ["exception", {}] });
    client.send("not a packet");
    expect(await client.next()).toMatchObject({
      type: MessageEventTypes.ERROR,
    });
    client.say("raw", null, 4);
    expect(await client.next()).toBe("text");
    expect(await client.next()).toEqual(new Uint8Array([1, 2]));
    expect(await client.next()).toBe("more");
    expect(await client.next()).toEqual(new Uint8Array([3]));
    expect(await client.next()).toBe("corked");
    // Bun's status, and not the length of what was given.
    expect(await client.next()).toMatchObject({
      id: 4,
      data: [[21, 19, 21, 18, expect.anything()]],
    });

    const all = proxy.wire;
    expect(all.length).toBeGreaterThan(25);
    expect(all.every(({ data }) => typeof data !== "string")).toBe(true);
    const text = all
      .map(({ data }) => Buffer.from(data as Uint8Array).toString("latin1"))
      .join("\n");
    for (const word of ["said", "type", "namespace", "corked", "/chat"])
      expect(text).not.toContain(word);

    // Beside it, a plain gateway is as it was: the control.
    const open = await connect(proxy.port, "/open", { publicKey: null });
    open.say("say", "in the open");
    expect(await open.next()).toEqual(event("said", { text: "in the open" }));
    expect(proxy.wire.at(-1)!.data).toContain("in the open");
  });

  it("hands text over as text and bytes as a Buffer, to a handler without an event too", async () => {
    const heard: unknown[] = [];
    @WebSocketGateway({ path: "/all" })
    class CatchAll {
      @SubscribeMessage("events")
      any(@MessageBody() data: unknown) {
        heard.push(data);
      }
    }
    @WebSocketGateway({ path: "/sealed" })
    @Encrypted()
    class Sealed extends CatchAll {}
    const { port } = await serve([CatchAll, Sealed]);
    for (const [path, publicKey] of [
      ["/all", null],
      ["/sealed", KEYS.publicKey],
    ] as const) {
      const client = await connect(port, path, { publicKey });
      client.send(JSON.stringify({ type: 99 }));
      client.send(Buffer.from(JSON.stringify({ type: 98 })));
      await until(() => heard.length === 2);
      const [text, bytes] = heard.splice(0);
      expect(text).toBe('{"type":99}');
      expect(Buffer.isBuffer(bytes)).toBe(true);
      expect(String(bytes)).toBe('{"type":98}');
    }
  });

  it("is spoken to by the client that bun-client generates from the app's document", async () => {
    const { app, adapter, port } = await serve([ChatGateway, OpenGateway]);
    const info = { title: "Chat", version: "1" };
    const { document } = gatewayAsyncApi(app, info);
    const channels = document.channels as Record<string, object>;
    expect(channels.chat).toHaveProperty("x-bunnery-encryption", true);
    expect(channels.open).not.toHaveProperty("x-bunnery-encryption");
    const { code } = generateRoutes(
      generateOpenApi(adapter.instance, info).document,
      { asyncapi: document },
    );
    const facts = (path: string) =>
      new RegExp(`"${path}": (\\{ path[^}]*\\}[^}]*\\})`).exec(code)?.[1];
    expect(facts("/chat")).toContain("encrypted: true");
    expect(facts("/open")).toBeDefined();
    expect(facts("/open")).not.toContain("encrypted");

    const room = channel(
      createClient({ baseUrl: `http://127.0.0.1:${port}` }),
      {
        path: "/chat",
        codec: "bun-nest",
        encrypted: true,
        replies: { value: "value ack" },
      } as unknown as ChannelContract,
      { encryptor: createEncryptor({ publicKeys: KEYS.publicKey }) } as never,
    ) as unknown as {
      request: (type: string, data: unknown) => Promise<unknown>;
      close: () => void;
    };
    later(() => room.close());
    expect(await room.request("value", "quiet")).toBe("QUIET");
  });

  it("has the namespace and the query sealed, with the path", async () => {
    @WebSocketGateway({ path: "/ws", namespace: "/rooms" })
    @Encrypted()
    class Rooms {
      @SubscribeMessage("say")
      say(@ConnectedSocket() client: Client) {
        return { event: "search", data: client.data.search };
      }
    }
    @WebSocketGateway({ path: "/ws", namespace: "/other" })
    @Encrypted()
    class Other {
      handleConnection() {
        events.push("the other room");
      }
    }
    const { port } = await serve([Rooms, Other]);
    const client = await connect(port, "/ws/rooms?a=1&b=%20");
    client.say("say");
    expect(await client.next()).toEqual(event("search", "?a=1&b=%20"));

    // Led to another room on the way, or with another query.
    for (const target of ["/ws/other?a=1", "/ws/rooms?a=2", "/ws/rooms"]) {
      const proxy = relay(port);
      proxy.rewrite = () => target;
      const led = await connect(proxy.port, "/ws/rooms?a=1");
      expect(await led.closed).toEqual([1008, "WRONG_ROUTE"]);
    }
    expect(events).toEqual([]);
  });

  it("has the subprotocol sealed", async () => {
    const { port } = await serve([ChatGateway]);
    const client = await connect(port, "/chat", { protocols: ["v1", "v2"] });
    client.say("say", "hi");
    await client.next(
      (packet) => (packet as { data: [string] }).data[0] === "said",
    );
    const url = `ws://127.0.0.1:${port}/chat`;
    const open = await createEncryptor({ publicKeys: KEYS.publicKey })[
      "~channel"
    ]();
    // A client whose list was changed: it seals what it asked for.
    const Real = globalThis.WebSocket;
    const changed = function (to: string) {
      return new Real(to, ["v9"]);
    };
    globalThis.WebSocket = changed as never;
    later(() => (globalThis.WebSocket = Real));
    const socket = open(url, ["v1"]);
    globalThis.WebSocket = Real;
    const [code, reason] = await new Promise<[number, string]>((resolve) => {
      socket.onclose = (end) => resolve([end.code, end.reason]);
    });
    expect([code, reason]).toEqual([1008, "WRONG_ROUTE"]);
  });

  it("behind a proxy that changes the path, socketPath says which one the client called", async () => {
    @WebSocketGateway({ path: "/own" })
    @Encrypted({ socketPath: ({ path }) => `/v2${path}` })
    class Own {}
    @WebSocketGateway({ path: "/chat" })
    @Encrypted()
    class Default {}
    const { port } = await serve([Own, Default], {
      encryption: EncryptionModule.forRoot({
        keys: KEYS.privateKey,
        socketPath: ({ path }) => `/api${path}`,
      }),
    });
    const proxy = relay(port);
    proxy.rewrite = (target) => target.replace(/^\/(api|v2)/, "");
    for (const [path, ended] of [
      ["/api/chat?x=1", false],
      ["/v2/own", false],
      ["/api/own", true],
      ["/v2/chat", true],
    ] as const) {
      const client = await connect(proxy.port, path);
      const end = await Promise.race([
        client.closed,
        // Time enough for a close that should not come; one that should is waited for.
        Bun.sleep(ended ? 4_000 : 30).then(() => "open"),
      ]);
      expect([path, end]).toEqual([
        path,
        ended ? [1008, "WRONG_ROUTE"] : "open",
      ]);
    }
  });
});

describe("handleConnection", () => {
  it("runs once the connection is encrypted, after the upgrade's own checks", async () => {
    const steps: string[] = [];
    const adapter = new BunHttpAdapter(0, {
      websocket: {
        onUpgrade: (req) => {
          steps.push("upgrade");
          if (req.query.token !== "right") throw new Error("not signed in");
          return { custom: { user: "ada" } };
        },
      },
    });
    const users: unknown[] = [];
    @WebSocketGateway({ path: "/chat" })
    @Encrypted()
    class Gateway {
      handleConnection(client: BunNestWebSocketClient<{ user: string }>) {
        steps.push("connected");
        users.push(client.data.custom.user);
      }

      handleDisconnect() {
        steps.push("disconnected");
      }
    }
    const { port } = await serve([Gateway], {
      adapter: adapter as unknown as BunHttpAdapter,
      sockets: () => adapter.webSocketAdapter as never,
    });
    const listened: string[] = [];
    for (const name of ["connect", "open", "disconnect", "close"] as const)
      adapter.webSocketAdapter.on(name, () => void listened.push(name));
    // Says nothing: the gateway does not hear of it, nor of its end.
    const silent = await connect(port, "/chat?token=right", {
      publicKey: null,
    });
    await Bun.sleep(30);
    expect(steps).toEqual(["upgrade"]);
    silent.close();
    await silent.closed;
    // Refused at the upgrade: there is no connection to encrypt.
    const refused = await connect(port, "/chat?token=wrong");
    expect([1002, 1006]).toContain((await refused.closed)[0]);
    expect(steps).toEqual(["upgrade", "upgrade"]);
    const client = await connect(port, "/chat?token=right");
    await until(() => steps.length === 4);
    client.close();
    await until(() => steps.length === 5);
    // Nor do the adapter's own listeners hear of the silent one.
    expect(listened).toEqual(["connect", "open", "disconnect", "close"]);
    expect(steps.slice(2)).toEqual(["upgrade", "connected", "disconnected"]);
    expect(users).toEqual(["ada"]);
  });

  it("no handler, guard or interceptor runs for a message before that", async () => {
    const ran: string[] = [];
    @Injectable()
    class Guard {
      canActivate() {
        ran.push("guard");
        return true;
      }
    }
    @Injectable()
    class Interceptor {
      intercept(_: unknown, next: { handle: () => never }) {
        ran.push("interceptor");
        return next.handle();
      }
    }
    @WebSocketGateway({ path: "/chat" })
    @Encrypted()
    @UseGuards(Guard)
    @UseInterceptors(Interceptor)
    class Gateway {
      handleConnection() {
        ran.push("connection");
      }

      @SubscribeMessage("say")
      say() {
        ran.push("handler");
      }
    }
    const { port } = await serve([Gateway]);
    const packet = JSON.stringify(event("say", "x"));
    for (const first of [packet, Buffer.from(packet)]) {
      const client = await connect(port, "/chat", { publicKey: null });
      client.send(first);
      client.send(packet);
      expect(await client.closed).toEqual([
        1008,
        typeof first === "string" ? "ENCRYPTION_REQUIRED" : "MALFORMED",
      ]);
      expect(client.got).toEqual([]);
    }
    expect(ran).toEqual([]);
    const client = await connect(port, "/chat"); // control
    client.say("say", "x");
    await until(() => ran.length === 4);
    expect(ran).toEqual(["connection", "guard", "interceptor", "handler"]);
  });
});

describe("a client that cannot be served", () => {
  it("a plain one is closed with 1008, and one with another key too", async () => {
    const { port } = await serve([ChatGateway]);
    const plain = await connect(port, "/chat", { publicKey: null });
    plain.say("say", "in plain text");
    expect(await plain.closed).toEqual([1008, "ENCRYPTION_REQUIRED"]);
    expect(plain.got).toEqual([]);
    const { publicKey } = generateEncryptionKeys({ id: "other" });
    const stranger = await connect(port, "/chat", { publicKey });
    expect(await stranger.closed).toEqual([1008, "UNKNOWN_KEY"]);
    expect(events).toEqual([]);
  });

  it("with keys that cannot be loaded, everyone is, with 1011, and it is logged once", async () => {
    const lines: string[] = [];
    const log = (...parts: unknown[]) =>
      void lines.push(parts.map((part) => Bun.inspect(part)).join(" "));
    const { port } = await serve([ChatGateway], {
      encryption: EncryptionModule.forRoot({
        keys: async () => {
          throw new Error("the vault is down");
        },
      }),
      logger: {
        logger: { log() {}, warn: log, error: log, debug() {}, verbose() {} },
      },
    });
    for (let at = 0; at < 2; at++) {
      const client = await connect(port, "/chat");
      expect(await client.closed).toEqual([1011, "ENCRYPTION_UNAVAILABLE"]);
      expect(client.got).toEqual([]);
    }
    expect(lines.filter((line) => line.includes("vault is down"))).toHaveLength(
      1,
    );
    expect(events).toEqual([]);
  });

  it("the adapter's close reaches those that are encrypted and those that are not yet", async () => {
    const { adapter, sockets, port } = await serve([ChatGateway]);
    const open = await connect(port, "/chat");
    const silent = await connect(port, "/chat", { publicKey: null });
    sockets.close(adapter.getBunServer() as never);
    expect(await open.closed).toEqual([1001, "Server closing"]);
    expect(await silent.closed).toEqual([1001, "Server closing"]);
  });
});

describe("what a gateway writes by itself", () => {
  /** A served {@link ChatGateway} with two clients, and their sockets on the server. */
  async function pair() {
    const served = await serve([ChatGateway, OpenGateway]);
    const gateway = served.app.get(ChatGateway);
    gateway.clients.length = 0;
    const one = await connect(served.port, "/chat");
    const two = await connect(served.port, "/chat");
    await one.next();
    await two.next();
    const [first, second] = gateway.clients;
    return { ...served, one, two, first, second };
  }

  it("publishes to the encrypted clients of a topic, and to plain ones as they are", async () => {
    const { adapter, app, port, one, two, first, second } = await pair();
    const server = adapter.getBunServer() as unknown as Server<unknown>;
    const open = await connect(port, "/open", { publicKey: null });
    await until(() => app.get(OpenGateway).clients.length > 0);
    app.get(OpenGateway).clients.at(-1)!.subscribe("news");
    expect(first.subscribe("news")).toBe(true as never);
    second.subscribe("news");
    second.subscribe("own");
    expect(first.isSubscribed("news")).toBe(true);
    expect(second.subscriptions).toEqual(["news", "own"]);
    expect(server.subscriberCount("news")).toBe(3);

    expect(server.publish("news", "to all")).toBeGreaterThan(0);
    for (const client of [one, two, open])
      expect(await client.next()).toBe("to all");
    // A client's own: the other encrypted ones.
    for (const method of ["publish", "publishText"] as const)
      expect(first[method]("news", method)).toBeGreaterThan(0);
    first.publishBinary("news", new Uint8Array([7]));
    expect(await two.next()).toBe("publish");
    expect(await two.next()).toBe("publishText");
    expect(await two.next()).toEqual(new Uint8Array([7]));

    second.unsubscribe("news");
    expect(second.subscriptions).toEqual(["own"]);
    expect(server.subscriberCount("news")).toBe(2);
    server.publish("news", "to the rest");
    expect(await one.next()).toBe("to the rest");
    first.close(4000);
    await one.closed;
    expect(server.subscriberCount("news")).toBe(1);
    expect(first.publish("own", "late")).toBeGreaterThanOrEqual(0);
    await Bun.sleep(20);
    expect(one.got.filter((each) => typeof each === "string")).toEqual([
      "to all",
      "to the rest",
    ]);
    expect(open.got).toEqual(["to all", "to the rest"]);
  });

  it("Bun's own publish, under ours, sends an encrypted client nothing", async () => {
    const { adapter, two, first, second } = await pair();
    const server = adapter.getBunServer();
    first.subscribe("news");
    second.subscribe("news");
    const own = Object.getPrototypeOf(server) as Server<unknown>;
    expect(own.publish.call(server as never, "news", "in plain text")).toBe(0);
    expect(native(first).publish.call(first, "news", "plain")).toBe(0);
    second.emit("after");
    expect(await two.next()).toMatchObject({ data: ["after"] });
  });

  it("publishToSelf includes the sender, as Bun's does", async () => {
    const adapter = new BunHttpAdapter(0, {
      websocket: { wsOptions: { publishToSelf: true } },
    });
    const { app, port } = await serve([ChatGateway], {
      adapter,
      sockets: () => adapter.webSocketAdapter,
    });
    const client = await connect(port, "/chat");
    await client.next();
    const [socket] = app.get(ChatGateway).clients.slice(-1);
    socket.publish("news", "not subscribed");
    socket.subscribe("news");
    socket.publish("news", "to myself");
    expect(await client.next()).toBe("to myself");
  });

  it("what cannot be encrypted is refused, and nothing is sent", async () => {
    const { one, first } = await pair();
    for (const write of [
      () => first.ping("data"),
      () => first.pong("data"),
      () => first.send({} as never),
      () => first.send(new Blob(["x"]) as never),
      () => first.publish("news", 1 as never),
    ])
      expect(write).toThrow("on an encrypted gateway");
    first.ping();
    first.pong();
    first.emit("after");
    expect(await one.next()).toMatchObject({ data: ["after"] });
  });

  it("a close reason is left out, with a warning, and the code is kept", async () => {
    const lines: string[] = [];
    const { app, port } = await serve([ChatGateway], {
      logger: {
        logger: {
          log() {},
          error() {},
          warn: (line: string) => void lines.push(line),
        },
      },
    });
    for (let at = 0; at < 2; at++) {
      const client = await connect(port, "/chat");
      await client.next();
      const [socket] = app.get(ChatGateway).clients.slice(-1);
      socket.close(4001, "the account of Ada is closed");
      expect(await client.closed).toEqual([4001, ""]);
      expect(socket.send("late")).toBe(0);
    }
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("left out");
    expect(lines[0]).not.toContain("Ada");
  });
});

describe("what is wrong fails the start", () => {
  const bootError = async (
    gateways: (new () => object)[],
    encryption?: ReturnType<typeof EncryptionModule.forRoot>,
  ) => {
    const error = await failureOf(serve(gateways, { encryption }));
    expect(error).toBeInstanceOf(Error);
    return (error as Error).message;
  };

  it("gateways that share a connection and do not agree", async () => {
    @WebSocketGateway({ path: "/chat" })
    class Plain {}
    @WebSocketGateway({ namespace: "*" })
    class Everything {}
    @WebSocketGateway({ path: "chat/" })
    @Encrypted()
    class Same {}
    expect(await bootError([ChatGateway, Plain])).toBe(
      "ChatGateway and Plain share their connections, on /chat, and @Encrypted() is on one of them only: put it on both, or give them different paths",
    );
    expect(await bootError([Everything, ChatGateway])).toContain(
      "Everything and ChatGateway share their connections, on /* and /chat",
    );
    // Both of them encrypted: the control.
    const { port } = await serve([ChatGateway, Same]);
    const client = await connect(port, "/chat");
    client.say("value", "x", 1);
    await client.next((packet) => (packet as { id?: number }).id === 1);
  });

  it("@Encrypted() on one message, options of a route, and a socketPath that is none", async () => {
    @WebSocketGateway()
    class Message {
      @Encrypted()
      @SubscribeMessage("say")
      say() {}
    }
    @WebSocketGateway()
    @Encrypted({ required: false, maxBytes: 1 })
    class Options {}
    @WebSocketGateway()
    @Encrypted({ socketPath: "/api" as never })
    class Path {}
    expect(await bootError([Message])).toBe(
      "@Encrypted() on Message.say: a connection is encrypted as a whole, so put it on Message",
    );
    expect(await bootError([Options])).toBe(
      "@Encrypted() on Options: required, maxBytes are for HTTP routes; a gateway takes socketPath",
    );
    expect(await bootError([Path])).toBe(
      "@Encrypted() on Path: socketPath must be a function",
    );
    expect(
      await bootError(
        [],
        EncryptionModule.forRoot({
          keys: KEYS.privateKey,
          socketPath: 1 as never,
        }),
      ),
    ).toBe("EncryptionModule.forRoot(): socketPath must be a function");
  });

  it("without the module, and with an adapter that does not encrypt", async () => {
    @Module({ providers: [ChatGateway] })
    class Without {}
    expect(String(await failureOf(start(Without)))).toContain(
      "EncryptionService",
    );
    for (const sockets of [
      (app: unknown) => new WsAdapter(app as never),
      // One of ours, on a router that is not the application's.
      () =>
        new BunWebSocketAdapter({
          httpAdapter: new BunHttpAdapter(0) as never,
        }),
    ]) {
      const error = await failureOf(
        serve([ChatGateway], { sockets: sockets as never }),
      );
      expect((error as Error).message).toStartWith(
        "@Encrypted() on ChatGateway: the application's gateways must be served by @bunnery/nest's BunWebSocketAdapter",
      );
    }
  });
});

describe("an application without HTTP", () => {
  it("that serves its gateways is refused, and one that does not is not", async () => {
    const module = moduleWith({ providers: [ChatGateway] });
    const options = { logger: false, abortOnError: false } as const;
    const service = await NestFactory.createMicroservice(module, {
      ...options,
      transport: Transport.TCP,
      options: { port: 0 },
    });
    service.useWebSocketAdapter(
      new BunWebSocketAdapter({
        newInstance: true,
        listen: { port: 0 },
        router: new BunRouter(),
      }),
    );
    // Closing one that failed to start fails the same way.
    later(() => failureOf(service.close()));
    const error = await failureOf(service.init());
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as Error).message).toStartWith(
      "@Encrypted() on ChatGateway: the application's gateways must be served",
    );
    // A script that only wants the application's providers.
    const context = await NestFactory.createApplicationContext(module, options);
    later(() => context.close());
    expect(context.get(ChatGateway)).toBeDefined();
  });
});

describe("a gateway on a port of its own", () => {
  /** A free port. */
  const freePort = () => {
    const server = Bun.serve({ port: 0, fetch: () => new Response() });
    const port = server.port!;
    void server.stop(true);
    return port;
  };

  it("is encrypted there, and the plain one on the same path elsewhere is not", async () => {
    const own = freePort();
    @WebSocketGateway(own, { path: "/chat" })
    @Encrypted()
    class Apart {
      @SubscribeMessage("join")
      join(@ConnectedSocket() client: Client) {
        client.subscribe("news");
        return { event: "joined", data: null };
      }
    }
    @WebSocketGateway({ path: "/chat" })
    class Shared extends Apart {}
    // `Shared` inherits nothing of `@Encrypted()` that is its own.
    Reflect.defineMetadata(
      "@bunnery/nest/encryption:encrypted",
      undefined,
      Shared,
    );
    Reflect.defineMetadata("__guards__", [], Shared);
    const { port, app } = await serve([Apart, Shared]);
    const plain = await connect(port, "/chat", { publicKey: null });
    const sealed = await connect(own, "/chat");
    for (const client of [plain, sealed]) {
      client.say("join");
      expect(await client.next()).toEqual(event("joined", null));
    }
    const wrong = await connect(own, "/chat", { publicKey: null });
    wrong.say("join");
    expect(await wrong.closed).toEqual([1008, "ENCRYPTION_REQUIRED"]);
    const server = (app.getHttpAdapter() as unknown as BunHttpAdapter)
      .server as unknown as Server<unknown>;
    server.publish("news", "on the shared server");
    expect(await plain.next()).toBe("on the shared server");
    await Bun.sleep(20);
    expect(sealed.got).toHaveLength(1);
  });
});

describe("with an EncryptionModule for each part", () => {
  it("a gateway has the keys of its own part", async () => {
    const other = generateEncryptionKeys({ id: "other" });
    @WebSocketGateway({ path: "/other" })
    @Encrypted()
    class OtherGateway {}
    @Module({
      imports: [
        EncryptionModule.forRoot({ keys: other.privateKey, global: false }),
      ],
      providers: [OtherGateway],
    })
    class OtherPart {}
    const { port } = await serve([ChatGateway], {
      encryption: {
        module: class Parts {},
        imports: [
          OtherPart,
          EncryptionModule.forRoot({ keys: KEYS.privateKey }),
        ],
      },
    });
    for (const [path, right, wrong] of [
      ["/chat", KEYS, other],
      ["/other", other, KEYS],
    ] as const) {
      await connect(port, path, { publicKey: right.publicKey });
      const refused = await connect(port, path, { publicKey: wrong.publicKey });
      expect(await refused.closed).toEqual([1008, "UNKNOWN_KEY"]);
    }
  });
});

describe("beside an encrypted channel of @bunnery/common", () => {
  it("each has its own clients, and one client speaks to both", async () => {
    const adapter = new BunHttpAdapter(0);
    const contract = channelContract({
      path: "/channel",
      receives: { say: z.object({ text: z.string() }) },
      sends: { said: z.object({ text: z.string() }) },
      replies: { say: "said" },
      encrypted: true,
    });
    const served = defineChannel(contract);
    adapter.instance.ws(
      served.path,
      served.handler(
        { say: (_, { text }) => ({ text }) },
        { decryptor: createDecryptor({ keys: KEYS.privateKey }) },
      ),
    );
    const { port } = await serve([ChatGateway], {
      adapter,
      // The one the channel above was registered on.
      sockets: () => adapter.webSocketAdapter,
    });
    const one = await connect(port, "/channel");
    one.send(JSON.stringify({ type: "say", data: { text: "hi" } }));
    expect(await one.next()).toEqual({ type: "said", data: { text: "hi" } });
    const two = await connect(port, "/chat");
    two.say("say", "hi");
    await two.next(
      (packet) => (packet as { data: [string] }).data[0] === "said",
    );
  });
});
