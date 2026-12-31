import type { BunNestWebSocketClient, WsAckFunction } from "@bunnery/nest";
import type {
  OnGatewayConnection,
  OnGatewayDisconnect,
} from "@nestjs/websockets";
import {
  Ack,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from "@nestjs/websockets";

@WebSocketGateway({ path: "/chat" })
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly room = new Set<BunNestWebSocketClient>();

  handleConnection(client: BunNestWebSocketClient) {
    this.room.add(client);
  }

  handleDisconnect(client: BunNestWebSocketClient) {
    this.room.delete(client);
  }

  /** On socket.io: this.server.emit("said", text). */
  @SubscribeMessage("say")
  say(@MessageBody() text: string) {
    for (const one of this.room) one.emit("said", text);
  }

  /** An acknowledgement, unchanged from socket.io. */
  @SubscribeMessage("save")
  save(
    @MessageBody() note: string,
    @Ack() ack: WsAckFunction<[length: number]>,
  ) {
    ack(note.length);
  }
}
