import type { BunNestWebSocketClient } from "@bunnery/nest";
import {
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from "@nestjs/websockets";

@WebSocketGateway({ path: "/chat" })
export class ChatGateway {
  private readonly room = new Set<BunNestWebSocketClient>();

  handleConnection(client: BunNestWebSocketClient) {
    this.room.add(client);
    client.emit("welcome", "Hello");
  }

  handleDisconnect(client: BunNestWebSocketClient) {
    this.room.delete(client);
  }

  @SubscribeMessage("say")
  say(@MessageBody() text: string) {
    for (const one of this.room) one.emit("said", text);
  }
}
