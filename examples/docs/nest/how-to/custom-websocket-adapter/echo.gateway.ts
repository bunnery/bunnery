import type { WsResponse } from "@nestjs/websockets";
import {
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from "@nestjs/websockets";

@WebSocketGateway()
export class EchoGateway {
  @SubscribeMessage("echo")
  echo(@MessageBody() text: string): WsResponse<string> {
    return { event: "echo", data: text };
  }
}
