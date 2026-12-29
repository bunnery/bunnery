import type { WsResponse } from "@nestjs/websockets";
import {
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from "@nestjs/websockets";

// No port: it rides the HTTP server, on port 3000.
@WebSocketGateway()
export class ChatGateway {
  @SubscribeMessage("say")
  say(@MessageBody() text: string): WsResponse<string> {
    return { event: "said", data: text };
  }
}
