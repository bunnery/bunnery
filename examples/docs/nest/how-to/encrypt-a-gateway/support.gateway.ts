import type { BunNestWebSocketClient } from "@bunnery/nest";
import { Encrypted } from "@bunnery/nest/encryption";
import {
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from "@nestjs/websockets";

@WebSocketGateway({ path: "/support" })
@Encrypted()
export class SupportGateway {
  handleConnection(client: BunNestWebSocketClient) {
    client.emit("said", { text: "How can we help?" });
  }

  @SubscribeMessage("say")
  say(@MessageBody() message: { text: string }) {
    return { event: "said", data: { text: `We got: ${message.text}` } };
  }
}
