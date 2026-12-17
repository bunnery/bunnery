/**
 * The process of `encryptionGatewayLeaks.nest.test.ts`: a Nest application
 * with its own logger, in production mode, whose gateway writes a secret to
 * its client in every way there is, and a proxy that writes down what passes.
 *
 * `bun server.ts <encrypted|plain|native> <secret> <output file>`: `plain` is
 * the same gateway without `@Encrypted()`, and `native` an encrypted one that
 * goes around the adapter, to show what the proxy would see.
 */
import type { Server } from "bun";
import type { BunNestWebSocketClient, WsAckFunction } from "../../../lib";
import { Module, UseFilters } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  Ack,
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WsException,
} from "@nestjs/websockets";
import { Buffer } from "node:buffer";
import process from "node:process";
import { concat, of, throwError } from "rxjs";
import { z } from "zod";
import {
  BunHttpAdapter,
  Emits,
  ValidateMessage,
  ValidationExceptionFilter,
} from "../../../lib";
import { Encrypted, EncryptionModule } from "../../../lib/encryption";
import { KEYS } from "../../encryptionFixtures";
import {
  connect,
  native,
  proxyTo,
  until,
} from "../../encryptionGatewayFixtures";
import "reflect-metadata";

const [, , mode, secret = "", output = ""] = process.argv;
const plain = mode === "plain";

const adapter = new BunHttpAdapter(0);
const sockets: BunNestWebSocketClient[] = [];
/** What a write that is refused said. */
const refused: string[] = [];
const attempt = (write: () => unknown) => {
  try {
    write();
  } catch (error) {
    refused.push(String(error));
  }
};

@WebSocketGateway({ path: "/leaks" })
@UseFilters(ValidationExceptionFilter)
@Emits({ checked: z.object({ card: z.literal("none") }) })
class LeaksGateway {
  handleConnection(client: BunNestWebSocketClient) {
    sockets.push(client);
    client.emit("hello", secret);
    client.send(`raw ${secret}`);
  }

  @SubscribeMessage("return")
  returns(@MessageBody() card: string) {
    return { event: "returned", data: card };
  }

  @SubscribeMessage("observable")
  observable(@MessageBody() card: string) {
    return concat(
      of({ event: "first", data: card }),
      throwError(() => new WsException(card)),
    );
  }

  @SubscribeMessage("ack")
  ack(@MessageBody() card: string, @Ack() ack: WsAckFunction) {
    ack(card, Buffer.from(secret));
  }

  @SubscribeMessage("value")
  value(@MessageBody() card: string) {
    return { card };
  }

  @SubscribeMessage("exception")
  exception(@MessageBody() card: string) {
    throw new WsException(`refused ${card}`);
  }

  @SubscribeMessage("crash")
  crash() {
    throw new Error("the payment service is down");
  }

  @SubscribeMessage("schema")
  @ValidateMessage(z.object({ card: z.enum([`not ${secret}`]) }))
  schema() {}

  @SubscribeMessage("emits")
  emits(@MessageBody() card: string) {
    return { event: "checked", data: { card } };
  }

  @SubscribeMessage("raw")
  raw(@ConnectedSocket() client: BunNestWebSocketClient) {
    const bytes = Buffer.from(secret);
    client.send(secret);
    client.send(bytes);
    client.sendText(secret);
    client.sendBinary(bytes);
    client.cork(() => client.send(secret));
    attempt(() => client.ping(secret));
    attempt(() => client.pong(secret));
    if (!plain) attempt(() => client.send({ secret } as never));
  }

  @SubscribeMessage("publish")
  publish(@ConnectedSocket() client: BunNestWebSocketClient) {
    for (const each of sockets) {
      each.subscribe("cards");
      each.subscribe(secret);
    }
    const server = adapter.getBunServer() as unknown as Server<unknown>;
    server.publish("cards", secret);
    server.publish(secret, Buffer.from(secret));
    client.publish("cards", secret);
    client.publishText("cards", secret);
    client.publishBinary("cards", Buffer.from(secret));
    return true;
  }

  @SubscribeMessage("native")
  native(@ConnectedSocket() client: BunNestWebSocketClient) {
    native(client).send.call(client, `around ${secret}`);
  }

  @SubscribeMessage("close")
  close(@ConnectedSocket() client: BunNestWebSocketClient) {
    client.close(4001, secret);
  }
}
if (!plain) Encrypted()(LeaksGateway);

let loads = 0;

@Module({
  imports: [
    EncryptionModule.forRoot({
      // Keys that cannot be loaded the first time.
      keys: async () => {
        if (loads++ === 0) throw new Error("the vault is down");
        return KEYS.privateKey;
      },
    }),
  ],
  providers: [LeaksGateway],
})
class AppModule {}

const app = await NestFactory.create(AppModule, adapter);
app.useWebSocketAdapter(adapter.webSocketAdapter);
await app.listen(0);
const proxy = proxyTo(Number(adapter.listeningPort));
const publicKey = plain ? null : KEYS.publicKey;
const join = () => connect(proxy.port, `/leaks?room=a`, { publicKey });

if (!plain) {
  // Closed, and asked again after a moment.
  await (
    await join()
  ).closed;
  await Bun.sleep(1_100);
}
/** What each event was answered with, in order. */
const outcomes: Record<string, unknown> = {};
const other = await join();
const client = await join();
await client.next((packet) => typeof packet === "string");
for (const name of [
  "return",
  "observable",
  "ack",
  "value",
  "exception",
  "crash",
  "schema",
  "emits",
  "raw",
  "publish",
]) {
  const from = client.got.length;
  client.say(name, secret, 1);
  // Answered after it, so everything of the event is here by then.
  client.say("value", "end", 2);
  await client.next((packet) => (packet as { id?: number }).id === 2);
  outcomes[name] = client.got.slice(from, -1).map((packet) => {
    const { data } = new Object(packet) as { data?: unknown[] };
    const first = data?.[0];
    if (first === "exception") return "exception";
    return typeof packet === "string" || packet instanceof Uint8Array
      ? "raw"
      : "packet";
  });
}
client.send(`${secret} is no packet`);
client.send(JSON.stringify({ type: 77, data: [secret] }));
client.send(Buffer.from(`{"type":2,"data":["${secret}`));
const from = client.got.length;
await until(() => client.got.length >= from + 2);
client.say("close");
outcomes.close = await client.closed;
await until(() => other.got.length >= 7);
outcomes.other = other.got.length;
if (mode === "native") {
  other.say("native");
  outcomes.native = await other.closed;
} else if (!plain) {
  // In plain text, to a gateway that is encrypted.
  const stranger = await connect(proxy.port, "/leaks", { publicKey: null });
  stranger.say("return", "nothing of ours");
  outcomes.stranger = [...(await stranger.closed), stranger.got.length];
}
await app.close();
await other.closed;

await Bun.write(
  output,
  JSON.stringify({
    outcomes,
    refused,
    closes: proxy.closes,
    wire: proxy.wire.map(({ data }) =>
      typeof data === "string" ? data : Buffer.from(data).toString("latin1"),
    ),
  }),
);
process.exit(0);
