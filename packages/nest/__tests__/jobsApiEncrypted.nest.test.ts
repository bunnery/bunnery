/**
 * `BunJobsApiModule` with an encrypted live-events socket: the decryptor of
 * `EncryptionModule`, injected into `forRootAsync`, is all it takes. The
 * module passes `websocket` on unchanged, and the socket shares the server
 * with a gateway, neither seeing the other's clients.
 */
import type { Decryptor } from "@bunnery/encryption/server";
import type { INestApplication } from "@nestjs/common";
import { createEncryptor } from "@bunnery/encryption";
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import {
  BunJobs,
  JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
  MemoryDriver,
} from "@bunnery/jobs";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { SubscribeMessage, WebSocketGateway } from "@nestjs/websockets";
import { afterEach, describe, expect, it } from "bun:test";
import { proxyTo } from "../../encryption/__tests__/channelHelpers";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { MessageEventTypes } from "../lib/BunWebSocketAdapter";
import { DECRYPTOR, EncryptionModule } from "../lib/encryption";
import { BunJobsApiModule } from "../lib/jobs/index";
import { connectWs } from "./helpers";
import "reflect-metadata";

const KEYS = generateEncryptionKeys({ id: "nest-jobs" });
/** A value that must never be seen on the wire. */
const MARKER = "marker-91c2-never-on-the-wire";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Waits until `check` is true. */
async function until(check: () => boolean): Promise<void> {
  const end = performance.now() + 5000;
  while (!check()) {
    if (performance.now() > end) throw new Error("waited too long");
    await Bun.sleep(5);
  }
}

describe("BunJobsApiModule, its socket encrypted", () => {
  it("takes the injected decryptor, serves encrypted clients beside a gateway, and refuses plain ones", async () => {
    const jobs = new BunJobs({
      namespace: `nest-api-enc-${Math.random().toString(36).slice(2, 8)}`,
      driver: new MemoryDriver(),
      publishEvents: true,
    });
    cleanups.push(() => jobs.close());
    const gatewayConnections: string[] = [];

    @WebSocketGateway({ namespace: "/chat" })
    class ChatGateway {
      handleConnection() {
        gatewayConnections.push("chat");
      }

      @SubscribeMessage("who")
      who() {
        return { event: "who", data: "chat" };
      }
    }

    @Module({
      imports: [
        BunJobsApiModule.forRootAsync({
          imports: [EncryptionModule.forRoot({ keys: KEYS.privateKey })],
          inject: [DECRYPTOR],
          useFactory: (decryptor: Decryptor) => ({
            jobs,
            basePath: "/admin/jobs",
            authorize: () => true,
            websocket: { encryption: { decryptor } },
          }),
        }),
      ],
      providers: [ChatGateway],
    })
    class AppModule {}

    const adapter = new BunHttpAdapter(30000);
    const app = (await NestFactory.create(AppModule, adapter, {
      logger: false,
    })) as INestApplication;
    app.useWebSocketAdapter(adapter.webSocketAdapter);
    cleanups.push(() => app.close());
    await app.listen(0);
    const port = Number(adapter.listeningPort);
    const proxy = proxyTo(port);
    cleanups.push(() => proxy.stop());

    // /meta says the socket is encrypted.
    const meta = (await (
      await fetch(`http://127.0.0.1:${port}/admin/jobs/meta`)
    ).json()) as { websocket: { encrypted?: boolean } };
    expect(meta.websocket.encrypted).toBe(true);

    // An encrypted client, through the proxy that records the wire.
    const open = await createEncryptor({ publicKeys: KEYS.publicKey })[
      "~channel"
    ]();
    const socket = open(`ws://127.0.0.1:${proxy.port}/admin/jobs/ws`, [
      JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
    ]);
    cleanups.push(() => socket.close());
    const frames: { type: string }[] = [];
    socket.onmessage = ({ data }) => {
      frames.push(JSON.parse(String(data)) as { type: string });
    };
    await until(() => frames.some((frame) => frame.type === "hello"));
    socket.send(
      JSON.stringify({ op: "subscribe", id: "s1", channels: ["queue/mail"] }),
    );
    await until(() => frames.some((frame) => frame.type === "ack"));
    await jobs.queue("mail").add("send", { to: MARKER });
    await until(() => frames.some((frame) => frame.type === "event"));
    const wire = proxy.wire
      .map(({ data }) =>
        typeof data === "string" ? data : new TextDecoder().decode(data),
      )
      .join("\n");
    expect(proxy.wire.every(({ data }) => typeof data !== "string")).toBe(true);
    for (const plain of [MARKER, "queue/mail", "hello"])
      expect(wire).not.toContain(plain);
    expect(gatewayConnections).toEqual([]);

    // A plain client is refused at the upgrade.
    const refused = await fetch(`http://127.0.0.1:${port}/admin/jobs/ws`, {
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Version": "13",
      },
    });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { code: string }).code).toBe(
      "UNSUPPORTED_SUBPROTOCOL",
    );

    // The gateway still answers its own clients, plain.
    const chat = await connectWs(`ws://127.0.0.1:${port}/chat`);
    chat.send({
      type: MessageEventTypes.EVENT,
      namespace: "/chat",
      data: ["who"],
    });
    const reply = await chat.waitFor((message) => message?.data?.[0] === "who");
    expect(reply.data[1]).toBe("chat");
    expect(gatewayConnections).toEqual(["chat"]);
    await chat.close();
  });
});
