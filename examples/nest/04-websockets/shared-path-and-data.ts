/**
 * Two gateways on one path share their connections, and each connection gets
 * its own copy of the router's upgrade data.
 *
 * ```bash
 * bun 04-websockets/shared-path-and-data.ts   # from examples/nest
 * ```
 *
 * - Gateways with the same `path` and no `namespace` hear every client of that
 *   path: one socket reaches both, and both see it connect.
 * - `setWebSocketUpgradeData()` on the HTTP adapter gives every upgrade the
 *   same data. Each connection gets its own copy of it (plain objects and
 *   arrays, at any depth), so a gateway writing to `client.data.custom`
 *   changes that connection's alone, and the router's stays as it was.
 */
import type { BunNestWebSocketClient } from "@bunnery/nest";
import { BunHttpAdapter } from "@bunnery/nest";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from "@nestjs/websockets";
import { checkEqual, summary } from "../shared/check";
import { step, title, waitFor } from "../shared/console";
import { connect } from "./fixtures/ws-client";
import "reflect-metadata";

title("A path two gateways share, and each connection's own data");

/** What every upgrade gets from the router. */
interface Visits {
  custom: { pages: string[] };
}

/** Takes notes on `/desk`, and counts the pages each connection visited. */
@WebSocketGateway({ path: "/desk" })
class NotesGateway {
  /** How many connections it saw open. */
  connected = 0;

  handleConnection() {
    this.connected++;
  }

  @SubscribeMessage("visit")
  visit(
    @ConnectedSocket() client: BunNestWebSocketClient<Visits["custom"]>,
    @MessageBody() page: string,
  ) {
    client.data.custom.pages.push(page);
    return { event: "visited", data: client.data.custom.pages.length };
  }
}

/** Runs polls on the same path. */
@WebSocketGateway({ path: "/desk" })
class PollsGateway {
  /** How many connections it saw open. */
  connected = 0;

  handleConnection() {
    this.connected++;
  }

  @SubscribeMessage("vote")
  vote(@MessageBody() choice: string) {
    return { event: "voted", data: choice };
  }
}

@Module({ providers: [NotesGateway, PollsGateway] })
class AppModule {}

const adapter = new BunHttpAdapter(0);
const shared: Visits = { custom: { pages: [] } };
adapter.setWebSocketUpgradeData(shared);
const app = await NestFactory.create(AppModule, adapter, { logger: false });
app.useWebSocketAdapter(adapter.webSocketAdapter);
await app.listen(0, "127.0.0.1");
const base = `ws://127.0.0.1:${adapter.listeningPort}`;

try {
  /* ---------------------------------------------------------------- */
  step("One socket on /desk reaches both gateways");

  const ada = await connect(`${base}/desk`);
  const notes = app.get(NotesGateway);
  const polls = app.get(PollsGateway);
  await waitFor("the notes gateway to see it", () => notes.connected === 1);
  await Bun.sleep(100); // time for a second gateway to see it, when there is one
  checkEqual(
    "both saw the connection",
    [notes.connected, polls.connected],
    [1, 1],
  );
  ada.emit("visit", "/home");
  ada.emit("vote", "tea");
  await waitFor(
    "the notes answer",
    () => ada.payloadsOf("visited").length === 1,
  );
  await Bun.sleep(100); // and for the vote's answer, when a gateway takes it
  checkEqual(
    "each gateway answered its own message",
    [ada.payloadsOf("visited"), ada.payloadsOf("voted")],
    [[1], ["tea"]],
  );

  /* ---------------------------------------------------------------- */
  step("Each connection has its own copy of the router's data");

  const grace = await connect(`${base}/desk`);
  ada.emit("visit", "/basket");
  grace.emit("visit", "/home");
  await waitFor(
    "the visits",
    () =>
      ada.payloadsOf("visited").length === 2 &&
      grace.payloadsOf("visited").length === 1,
  );
  checkEqual(
    "ada's pages count her visits only",
    ada.payloadsOf("visited"),
    [1, 2],
  );
  checkEqual(
    "grace starts from an empty list",
    grace.payloadsOf("visited"),
    [1],
  );
  checkEqual("the router's data is unchanged", shared.custom.pages, []);
  await Promise.all([ada.close(), grace.close()]);
} finally {
  await app.close();
}

summary();
