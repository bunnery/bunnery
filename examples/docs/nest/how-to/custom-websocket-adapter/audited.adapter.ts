import type { BunWebSocketServerType, WebSocketClient } from "@bunnery/nest";
import type { WsMessageHandler } from "@nestjs/common";
import { BunNestWebsocketAdapter, MessageEventTypes } from "@bunnery/nest";

/** The transform NestJS passes to bindMessageHandlers. */
type Transform = Parameters<BunNestWebsocketAdapter["bindMessageHandlers"]>[2];

/** Greets every connection, and logs every message a handler takes. */
export class AuditedAdapter extends BunNestWebsocketAdapter {
  /** How many messages reached a handler. */
  handled = 0;

  // Once per gateway; the callback runs for each connection.
  override bindClientConnect(
    server: BunWebSocketServerType | undefined,
    callback: (
      client: WebSocketClient,
      server: BunWebSocketServerType | undefined,
    ) => void,
  ): void {
    super.bindClientConnect(server, (client, liveServer) => {
      client.send(
        JSON.stringify({
          type: MessageEventTypes.EVENT,
          namespace: "/",
          data: ["hello", "welcome"],
        }),
      );
      callback(client, liveServer);
    });
  }

  // Once per connection: wrap each handler to log, time or authorise it.
  override bindMessageHandlers(
    client: WebSocketClient,
    handlers: WsMessageHandler<string>[],
    transform?: Transform,
  ): void {
    const audited = handlers.map((handler) => ({
      ...handler,
      callback: (...args: Parameters<typeof handler.callback>) => {
        this.handled++;
        console.log(
          `message "${handler.message}" on ${client.data.path} (${this.handled} so far)`,
        );
        return handler.callback(...args);
      },
    }));
    super.bindMessageHandlers(client, audited, transform);
  }
}
