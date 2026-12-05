import type { BunNestWebSocketClient } from "@kingsleyweb/bun-nest";
import {
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from "@nestjs/websockets";

@WebSocketGateway({ path: "/chat" })
export class ChatGateway {
  private room = new Set<BunNestWebSocketClient>();

  handleConnection(client: BunNestWebSocketClient) {
    this.room.add(client);
    client.emit("said", `${this.room.size} in the room`);
  }

  handleDisconnect(client: BunNestWebSocketClient) {
    this.room.delete(client);
  }

  @SubscribeMessage("say")
  say(@MessageBody() text: string) {
    for (const one of this.room) one.emit("said", text);
  }
}
