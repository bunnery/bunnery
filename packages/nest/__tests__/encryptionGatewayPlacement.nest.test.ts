/**
 * Which connections are an encrypted gateway's: told by the path, the port and
 * the router, and what becomes of one that is nobody's for sure. Whatever is
 * wrong there, or in an adapter of the application's own, the gateway never
 * hears of a client whose connection is not encrypted.
 *
 * `reflect-metadata` is imported last per the import-sort rule.
 */
import type { INestApplication, ModuleMetadata } from "@nestjs/common";
import type { BunNestWebSocketClient } from "../lib";
import type { EncryptionModuleOptions } from "../lib/encryption";
import type { Server, ServerWebSocket } from "bun";
import { Buffer } from "node:buffer";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import {
  Body,
  Controller,
  Injectable,
  Module,
  Post,
  Scope,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { Transport } from "@nestjs/microservices";
import { ExpressAdapter } from "@nestjs/platform-express";
import { WsAdapter } from "@nestjs/platform-ws";
import { Test } from "@nestjs/testing";
import {
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { BunHttpAdapter, BunWebSocketAdapter } from "../lib";
import { Encrypted, EncryptionModule } from "../lib/encryption";
import { failureOf, KEYS, moduleWith } from "./encryptionFixtures";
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
type Class = new () => object;

/** What no one may read on the way. */
const SECRET = "marker-4242";
/** What the gateways were told, in order. */
const heard: string[] = [];
afterEach(async () => {
  await endAll();
  heard.splice(0);
});

/** A free port. */
async function freePort(): Promise<number> {
  const server = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = server.port!;
  await server.stop(true);
  return port;
}

/** A gateway on `path` that writes as soon as it can, the secret when it is encrypted. */
function gateway(
  name: string,
  path: string | undefined,
  {
    encrypted = true,
    port = 0,
    options,
  }: {
    encrypted?: boolean;
    port?: number;
    options?: Parameters<typeof Encrypted>[0];
  } = {},
): Class {
  const says = `${name} ${encrypted ? SECRET : "says hello"}`;
  @WebSocketGateway(port, path === undefined ? {} : { path })
  class Any {
    handleConnection(client: Client) {
      heard.push(`${name} connected`);
      client.send(says);
    }

    handleDisconnect() {
      heard.push(`${name} disconnected`);
    }

    @SubscribeMessage("ask")
    ask(@MessageBody() text: string) {
      heard.push(`${name} asked ${text}`);
      return { event: "answer", data: says };
    }
  }
  if (encrypted) Encrypted(options)(Any);
  Object.defineProperty(Any, "name", { value: name });
  return Any;
}

/** A logger that keeps the errors. */
function errors() {
  const lines: string[] = [];
  const logger = {
    logger: {
      log() {},
      warn() {},
      error: (line: string) => void lines.push(line),
    },
  };
  return { lines, logger };
}

/** Whether anyone on the way could read the secret. */
const leaked = ({ wire }: ReturnType<typeof relay>) =>
  wire.some(
    ({ to, data }) =>
      to === "client" &&
      Buffer.from(data as Uint8Array)
        .toString("latin1")
        .includes(SECRET),
  );

/**
 * Connects through a proxy, asks, and says what came of it, once it is closed
 * or was sent `packets`. Only with none to come is there nothing to wait for
 * but time.
 */
async function visit(
  port: number,
  path: string,
  publicKey: string | null,
  packets: number | "closed" | "silence" = "closed",
) {
  const way = relay(port);
  const client = await connect(way.port, path, { publicKey });
  let end: [number, string] | undefined;
  void client.closed.then((how) => (end = how));
  client.say("ask", "me");
  if (packets === "silence") await Bun.sleep(60);
  else
    await until(
      () =>
        end !== undefined ||
        (packets !== "closed" && client.got.length >= packets),
    );
  // Anything that should not come would show.
  await Bun.sleep(20);
  return { end, got: client.got.length, leaked: leaked(way) };
}

/** The error of an application that does not start. */
async function bootError(started: Promise<unknown>): Promise<string> {
  const error = await failureOf(started);
  expect(error).toBeInstanceOf(Error);
  return (error as Error).message;
}

/** Nest's own adapter for `adapter`'s sockets. */
const ofAdapter = (adapter: BunHttpAdapter) => () => adapter.webSocketAdapter;

const WRONG_ROUTE: [number, string] = [1008, "WRONG_ROUTE"];

describe("a handler of router.ws() on the route of an encrypted gateway", () => {
  /** An application with such a handler, and what it saw. */
  const withOwn = async (
    gateways: Class[],
    route = "/support",
    first = false,
  ) => {
    const adapter = new BunHttpAdapter(0);
    const own: unknown[] = [];
    const add = () =>
      adapter.instance.ws(route, {
        open(ws: ServerWebSocket<unknown>) {
          own.push(ws.send(SECRET));
          own.push(Object.hasOwn(ws, "send"));
        },
        message(ws: ServerWebSocket<unknown>) {
          own.push(ws.send(SECRET));
        },
      } as never);
    if (first) add();
    const served = await serve(gateways, {
      adapter,
      sockets: ofAdapter(adapter),
    });
    if (!first) add();
    return { ...served, own };
  };

  it("writes nothing that can be read, however the path is written", async () => {
    const { port, own } = await withOwn([gateway("Support", "/support")]);
    for (const path of ["/support/", "/SUPPORT", "/Support?x=1"])
      for (const publicKey of [null, KEYS.publicKey]) {
        expect(await visit(port, path, publicKey)).toEqual({
          end: WRONG_ROUTE,
          got: 0,
          leaked: false,
        });
        // It was given a socket that cannot say anything in plain text.
        expect(own.splice(0, 2)).toEqual([0, true]);
      }
    expect(heard).toEqual([]);
    // The gateway's own path is served: the control.
    expect(await visit(port, "/support", KEYS.publicKey, 3)).toEqual({
      end: undefined,
      got: 3,
      leaked: false,
    });
  });

  it("nor on another port of the application", async () => {
    const other = await freePort();
    const { port } = await withOwn([
      gateway("Support", "/support"),
      gateway("Other", "/other", { encrypted: false, port: other }),
    ]);
    expect(await visit(other, "/support", KEYS.publicKey)).toEqual({
      end: WRONG_ROUTE,
      got: 0,
      leaked: false,
    });
    expect(await visit(other, "/other", null, 2)).toMatchObject({ got: 2 });
    expect((await visit(port, "/support", KEYS.publicKey, 3)).got).toBe(2 + 1);
  });

  it("nor where its own route takes the path first", async () => {
    const { port } = await withOwn(
      [gateway("Support", "/support")],
      "/:room",
      true,
    );
    expect(await visit(port, "/SUPPORT", null)).toMatchObject({
      end: WRONG_ROUTE,
      leaked: false,
    });
    const right = await visit(port, "/support", KEYS.publicKey, 2);
    expect(right).toMatchObject({ end: undefined, leaked: false });
    // A path that no gateway has is its own: the control.
    expect((await visit(port, "/elsewhere", null, 2)).leaked).toBeTrue();
  });

  it("nor for a plain gateway of the same path on another port, which is served without one", async () => {
    const other = await freePort();
    const gateways = () => [
      gateway("Support", "/support"),
      gateway("Plain", "/support", { encrypted: false, port: other }),
    ];
    const { app } = await serve(gateways());
    expect(await visit(other, "/support", null, 2)).toMatchObject({
      end: undefined,
      got: 2,
    });
    await app.close();
    await withOwn(gateways());
    expect(await visit(other, "/support", null)).toEqual({
      end: WRONG_ROUTE,
      got: 0,
      leaked: false,
    });
  });

  it("is reported, and not for every client", async () => {
    const { lines, logger } = errors();
    const { port } = await serve([gateway("Support", "/support")], {
      logger,
    });
    for (let i = 0; i < 3; i++) await visit(port, "/support/", null);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("reached the route of an encrypted gateway");
  });
});

describe("one server by two names, its port and none", () => {
  it("every gateway is on its own path, whatever the order", async () => {
    const port = await freePort();
    for (const [encrypted, plain] of [
      [0, port],
      [port, 0],
    ] as const) {
      const all = () => [
        gateway("One", "/e", { port: encrypted }),
        gateway("Plain", "/p", { encrypted: false, port: plain }),
        gateway("Two", "/e", { port: encrypted }),
      ];
      for (const order of [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
      ]) {
        const gateways = all();
        const adapter = new BunHttpAdapter(0, {
          websocket: { newInstance: true, listen: { port } },
        });
        const { app } = await serve(
          order.map((at) => gateways[at]),
          { adapter, sockets: ofAdapter(adapter) },
        );
        expect(await visit(port, "/p", null, 2)).toMatchObject({ got: 2 });
        expect(heard.filter((line) => !line.startsWith("Plain"))).toEqual([]);
        heard.splice(0);
        expect(await visit(port, "/e", KEYS.publicKey, 4)).toMatchObject({
          end: undefined,
          leaked: false,
        });
        for (const name of ["One", "Two"]) {
          expect(heard).toContain(`${name} connected`);
          expect(heard).toContain(`${name} asked me`);
        }
        await app.close();
        heard.splice(0);
      }
    }
  });

  it("one of each kind on one path is refused at start-up", async () => {
    const port = await freePort();
    const adapter = new BunHttpAdapter(0, {
      websocket: { newInstance: true, listen: { port } },
    });
    expect(
      await bootError(
        serve(
          [
            gateway("One", "/e"),
            gateway("Plain", "/e", { encrypted: false, port }),
          ],
          { adapter, sockets: ofAdapter(adapter) },
        ),
      ),
    ).toBe(
      "One and Plain share their connections, on /e, and @Encrypted() is on one of them only: put it on both, or give them different paths",
    );
  });

  it("and where that shows only later, their clients are closed", async () => {
    const port = await freePort();
    let shared: unknown;
    const { sockets } = await serve(
      [
        gateway("One", "/e"),
        gateway("Plain", "/e", { encrypted: false, port }),
      ],
      {
        sockets: (app) =>
          new BunWebSocketAdapter({
            newInstance: false,
            getServer: () => shared as never,
            router: (app.getHttpAdapter() as unknown as BunHttpAdapter)
              .instance,
          }),
      },
    );
    shared = sockets.getOrCreateWebsocketServer(port);
    for (const publicKey of [null, KEYS.publicKey])
      expect(await visit(port, "/e", publicKey)).toEqual({
        end: [1011, "ENCRYPTION_UNAVAILABLE"],
        got: 0,
        leaked: false,
      });
    expect(heard).toEqual([]);
  });
});

describe("an adapter of the application's own", () => {
  /** Serves each gateway on a second path too, which none declares. */
  class Twice extends BunWebSocketAdapter {
    override create(port: number, options: { path?: string }) {
      super.create(port, options);
      return super.create(port, {
        ...options,
        path: `/ws${options.path}`,
      });
    }
  }

  /** Gives each gateway the clients of a path of its own. */
  class Alias extends BunWebSocketAdapter {
    override bindClientConnect(
      ...[server, callback]: Parameters<
        BunWebSocketAdapter["bindClientConnect"]
      >
    ) {
      super.bindClientConnect(server, callback);
      this.router.ws("/legacy", this.wsHandler as never);
      this.on("connect", (client) => {
        if (client.data.path === "/legacy") callback(client, server);
      });
    }
  }

  for (const [name, Adapter, path] of [
    ["a path that no gateway declared", Twice, "/ws/support"],
    ["clients it picked itself", Alias, "/legacy"],
  ] as const)
    it(`that gives an encrypted gateway ${name} does not get through to it`, async () => {
      const { lines, logger } = errors();
      /** A gateway made for each connection, which Nest wires in a way of its own. */
      @Injectable({ scope: Scope.REQUEST })
      class PerRequest extends gateway("Scoped", "/support") {}
      for (const encrypted of [true, false]) {
        const { port, app } = await serve(
          [
            gateway("Support", "/support", { encrypted }),
            ...(encrypted ? [PerRequest] : []),
          ],
          {
            sockets: (made) =>
              new Adapter({ httpAdapter: made.getHttpAdapter() as never }),
            logger,
          },
        );
        const { got } = await visit(
          port,
          path,
          null,
          encrypted ? "silence" : 2,
        );
        // A plain gateway is served as before: the control.
        expect(got).toBe(encrypted ? 0 : 2);
        await Bun.sleep(20);
        expect(heard.length > 0).toBe(!encrypted);
        await app.close();
      }
      expect(lines.join("")).toContain(
        "a client whose connection is not encrypted was kept from it",
      );
    });

  it("that serves a gateway on another port than its own is refused", async () => {
    class OnePort extends BunWebSocketAdapter {
      override create(_: number, options: never) {
        return super.create(0, options);
      }
    }
    expect(
      await bootError(
        serve([gateway("Apart", "/a", { port: await freePort() })], {
          sockets: (app) =>
            new OnePort({ httpAdapter: app.getHttpAdapter() as never }),
        }),
      ),
    ).toStartWith(
      "@Encrypted() on Apart: the application's gateways must be served",
    );
  });
});

describe("gateways that share connections", () => {
  const other = generateEncryptionKeys({ id: "other" });
  const part = (
    one: Class,
    options: Partial<EncryptionModuleOptions> = {},
  ): Class => {
    @Module({
      imports: [
        EncryptionModule.forRoot({
          keys: KEYS.privateKey,
          global: false,
          ...options,
        } as never),
      ],
      providers: [one],
    })
    class Part {}
    return Part;
  };
  const start = (...parts: Class[]) =>
    serve([], { encryption: { module: class Parts {}, imports: parts } });
  const path = () => "/s";

  it("and would open them in different ways are refused", async () => {
    for (const [one, two] of [
      [
        part(gateway("One", "/s")),
        part(gateway("Two", "/s"), { keys: other.privateKey }),
      ],
      [
        part(gateway("One", "/*")),
        part(gateway("Two", "/s"), { audience: "two" }),
      ],
      [
        part(gateway("One", "/s")),
        part(gateway("Two", "/s"), { requirePostQuantum: true }),
      ],
      [
        part(gateway("One", "/s", { options: { socketPath: path } })),
        part(gateway("Two", "/s", { options: { socketPath: () => "/t" } })),
      ],
      [
        part(gateway("One", "/s")),
        part(gateway("Two", "/s"), { socketPath: path }),
      ],
    ])
      expect(await bootError(start(one, two))).toMatch(
        /^One and Two share their connections, on .*, and each has another decryptor or socketPath: /,
      );
  });

  it("and open them the same way are served, as are others", async () => {
    const socketPath = path;
    const { port } = await start(
      part(gateway("One", "/s"), { socketPath }),
      part(gateway("Two", "/s", { options: { socketPath } })),
      part(gateway("Apart", "/t"), { keys: other.privateKey }),
    );
    await visit(port, "/s", KEYS.publicKey, 4);
    expect(heard).toContain("One asked me");
    expect(heard).toContain("Two asked me");
    await visit(port, "/t", other.publicKey, 2);
    expect(heard).toContain("Apart asked me");
  });

  it("by a wildcard and the path it starts from, of both kinds, are refused", async () => {
    for (const order of [1, -1])
      expect(
        await bootError(
          serve(
            [
              gateway("Every", "/w/*"),
              gateway("Base", "/w", { encrypted: false }),
            ].sort(() => order),
          ),
        ),
      ).toContain("share their connections, on /w");
  });
});

describe("with @nestjs/testing", () => {
  @Controller("echo")
  class EchoController {
    @Post()
    @Encrypted()
    echo(@Body() body: unknown) {
      return body;
    }
  }
  const testing = async (metadata: ModuleMetadata, publicKeysPath?: string) =>
    Test.createTestingModule({
      imports: [
        moduleWith(
          metadata,
          EncryptionModule.forRoot({
            keys: KEYS.privateKey,
            publicKeysPath,
          }),
        ),
      ],
    }).compile();

  it("a module that is compiled before it has an adapter is served in full", async () => {
    const module = await testing(
      {
        controllers: [EchoController],
        providers: [gateway("Support", "/support")],
      },
      "/key",
    );
    const adapter = new BunHttpAdapter(0);
    const app = module.createNestApplication<INestApplication>(
      adapter as never,
      { logger: false },
    );
    app.useWebSocketAdapter(adapter.webSocketAdapter);
    later(() => app.close());
    await app.listen(0);
    const port = Number(adapter.listeningPort);
    expect(await visit(port, "/support", KEYS.publicKey, 2)).toMatchObject({
      end: undefined,
      leaked: false,
    });
    expect(heard).toContain("Support asked me");
    expect((await visit(port, "/support", null)).end).toEqual([
      1008,
      "ENCRYPTION_REQUIRED",
    ]);
    const url = `http://127.0.0.1:${port}`;
    expect((await fetch(`${url}/key`)).status).toBe(200);
    const send = encryptedFetch(
      createEncryptor({ publicKeys: KEYS.publicKey }),
    );
    const reply = await send(`${url}/echo`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"a":1}',
    });
    expect(reply.encrypted).toBe(true);
    expect(await reply.json()).toEqual({ a: 1 });
  });

  it("another adapter is refused, for routes and for gateways", async () => {
    for (const metadata of [
      { controllers: [EchoController] },
      { providers: [gateway("Support", "/support")] },
    ]) {
      const module = await testing(metadata);
      const app = module.createNestApplication<INestApplication>(
        new ExpressAdapter() as never,
        { logger: false },
      );
      app.useWebSocketAdapter(new WsAdapter(app));
      later(() => failureOf(app.close()));
      expect(await bootError(app.init())).toContain(
        "must be served by @bunnery/nest's BunHttpAdapter",
      );
    }
  });
});

describe("what would be plain text without a word", () => {
  it("a second application on one HTTP adapter, which has another WebSocket adapter", async () => {
    const adapter = new BunHttpAdapter(0);
    const port = await freePort();
    const one = () => [gateway("Support", "/support", { port })];
    const { app } = await serve(one(), { adapter });
    expect((await visit(port, "/support", KEYS.publicKey, 2)).got).toBe(2);
    await app.close();
    heard.splice(0);
    expect(
      await bootError(
        serve(one(), { adapter, sockets: (made) => new WsAdapter(made) }),
      ),
    ).toStartWith(
      "@Encrypted() on Support: the application's gateways must be served",
    );
  });

  it("@Encrypted() that comes after the application was created", async () => {
    const late = gateway("Late", "/late", { encrypted: false });
    @Controller()
    class LateController {
      @Post()
      post() {}
    }
    for (const [mark, name] of [
      [() => Encrypted()(late), "Late"],
      [() => Encrypted()(LateController), "LateController"],
      [
        () =>
          Encrypted()(
            LateController.prototype,
            "post",
            Object.getOwnPropertyDescriptor(LateController.prototype, "post")!,
          ),
        "LateController.post",
      ],
    ] as const) {
      const app = await NestFactory.create(
        moduleWith({ controllers: [LateController], providers: [late] }),
        new BunHttpAdapter(0),
        { logger: false, abortOnError: false },
      );
      app.useWebSocketAdapter(
        new BunWebSocketAdapter({
          httpAdapter: app.getHttpAdapter() as never,
        }),
      );
      later(() => app.close());
      mark();
      expect(await bootError(app.init())).toBe(
        `@Encrypted() on ${name}: it was put there after the application was created, which is too late to have an effect`,
      );
      for (const target of [
        late,
        LateController,
        Object.getOwnPropertyDescriptor(LateController.prototype, "post")!
          .value as object,
      ])
        Reflect.deleteMetadata("@bunnery/nest/encryption:encrypted", target);
    }
  });

  it("a connected microservice that starts first, and serves the gateways by itself", async () => {
    const port = await freePort();
    const adapter = new BunHttpAdapter(0);
    const app = await NestFactory.create(
      moduleWith({ providers: [gateway("Support", "/support", { port })] }),
      adapter,
      { logger: false, abortOnError: false },
    );
    app.useWebSocketAdapter(adapter.webSocketAdapter);
    const service = app.connectMicroservice(
      { transport: Transport.TCP, options: { port: 0 } },
      { deferInitialization: true },
    );
    service.useWebSocketAdapter(new WsAdapter(app));
    later(() => Promise.race([failureOf(app.close()), Bun.sleep(500)]));
    // Nest 12.1 and later leave the gateways to the application; before that,
    // the microservice wires them, to an adapter that does not encrypt.
    const started = await failureOf(app.startAllMicroservices());
    if (started instanceof Error) {
      expect(started.message).toStartWith(
        "@Encrypted() on Support: the application's gateways must be served",
      );
      expect(await visit(port, "/support", null, "silence")).toMatchObject({
        got: 0,
        leaked: false,
      });
    } else {
      await app.listen(0);
      expect((await visit(port, "/support", KEYS.publicKey, 2)).got).toBe(2);
    }
  });

  it("a route with the option of a gateway", async () => {
    @Controller()
    class Wrong {
      @Post()
      @Encrypted({ socketPath: () => "/x" })
      post() {}
    }
    expect(
      await bootError(
        NestFactory.create(
          moduleWith({ controllers: [Wrong] }),
          new BunHttpAdapter(0),
          { logger: false, abortOnError: false },
        ),
      ),
    ).toBe(
      "@Encrypted() on Wrong.post: socketPath is for gateways; a route has path",
    );
  });
});

describe("a client of an encrypted gateway", () => {
  it("is read in the form of its binaryType", async () => {
    const forms: string[] = [];
    const bytes = () => forms.filter((form) => !form.startsWith("String"));
    let read = 0;
    @WebSocketGateway({ path: "/bytes" })
    @Encrypted()
    class Bytes {
      handleConnection(client: Client) {
        client.binaryType = client.data.search.slice(1) as never;
      }

      @SubscribeMessage("events")
      any(@MessageBody() data: ArrayBuffer | Uint8Array) {
        forms.push(`${data.constructor.name} ${data.byteLength}`);
      }
    }
    const { port } = await serve([Bytes]);
    for (const type of ["nodebuffer", "arraybuffer", "uint8array"]) {
      const client = await connect(port, `/bytes?${type}`);
      client.send(new Uint8Array([1, 2, 3]));
      client.send("text");
      client.say("nothing");
      await Promise.race([client.closed, until(() => bytes().length > read)]);
      read++;
      // The two after it would close the client by now.
      expect(
        await Promise.race([client.closed, Bun.sleep(20).then(() => "open")]),
      ).toBe("open");
    }
    expect(bytes()).toEqual(["Buffer 3", "ArrayBuffer 3", "Uint8Array 3"]);
  });

  it("is forgotten when it goes, wherever it was at", async () => {
    @WebSocketGateway({ path: "/topic" })
    @Encrypted()
    class Topic {
      handleConnection(client: Client) {
        client.subscribe("news");
      }
    }
    const { port, sockets, adapter } = await serve([Topic]);
    const server = adapter.server as unknown as Server<unknown>;
    const known = (sockets as unknown as { _clients: Set<unknown> })._clients;
    const client = await connect(port, "/topic");
    await until(() => server.subscriberCount("news") === 1);
    const cleared = spyOn(globalThis, "clearTimeout");
    later(() => cleared.mockRestore());
    const silent = new WebSocket(`ws://127.0.0.1:${port}/topic`);
    await until(() => known.size === 2);
    cleared.mockClear();
    silent.close();
    await until(() => known.size === 1);
    // The time it had for its hello is over too.
    expect(cleared).toHaveBeenCalled();
    client.close();
    await until(() => known.size === 0);
    expect(server.subscriberCount("news")).toBe(0);
    const refused = await connect(port, "/topic", { publicKey: null });
    refused.say("ask");
    await refused.closed;
    await until(() => known.size === 0);
  });

  it("on a port of its own is reached by that server's publish()", async () => {
    const port = await freePort();
    @WebSocketGateway(port, { path: "/topic" })
    @Encrypted()
    class Apart {
      @WebSocketServer() server!: Server<unknown>;

      @SubscribeMessage("join")
      join(client: Client) {
        client.subscribe("news");
        return this.server.publish("news", SECRET) > 0;
      }
    }
    await serve([Apart]);
    const way = relay(port);
    const client = await connect(way.port, "/topic");
    client.say("join", null, 1);
    expect(await client.next()).toBe(SECRET);
    expect(await client.next()).toMatchObject({ id: 1, data: [true] });
    expect(leaked(way)).toBeFalse();
  });

  it("is sent frames that are not compressed, and publish() says when it is behind", async () => {
    const clients: Client[] = [];
    @WebSocketGateway({ path: "/topic" })
    @Encrypted()
    class Topic {
      handleConnection(client: Client) {
        clients.push(client);
        client.subscribe("news");
      }
    }
    @WebSocketGateway({ path: "/plain" })
    class Plain {
      handleConnection(client: Client) {
        client.subscribe("news");
      }
    }
    const { port, adapter } = await serve([Topic, Plain]);
    const server = adapter.server as unknown as Server<unknown>;
    await connect(port, "/topic");
    await until(() => clients.length === 1);
    const bun = native(clients[0]);
    let status: number | undefined;
    // eslint-disable-next-line @typescript-eslint/unbound-method -- it is called on the socket below
    const real = bun.send as (...args: unknown[]) => number;
    const compressed: unknown[] = [];
    bun.send = function (this: unknown, data: never, compress?: boolean) {
      compressed.push(compress);
      return status ?? real.call(this, data, compress);
    };
    later(() => void (bun.send = real as never));
    await connect(port, "/topic");
    await until(() => clients.length === 2);
    clients[1].send("x");
    expect(compressed).toEqual([false, false]); // the answer, and that one
    await connect(port, "/plain", { publicKey: null });
    await until(() => server.subscriberCount("news") === 3);
    expect(server.publish("news", "y")).toBeGreaterThan(0);
    status = -1; // for the encrypted ones alone
    expect(server.publish("news", "z")).toBe(-1);
  });
});
