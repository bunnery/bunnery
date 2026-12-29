import type { WsResponse } from "@nestjs/websockets";
import { SubscribeMessage, WebSocketGateway } from "@nestjs/websockets";

@WebSocketGateway({ path: "/ws", namespace: "scores" })
export class ScoresGateway {
  @SubscribeMessage("latest")
  latest(): WsResponse<string> {
    return { event: "score", data: "Lions 2, Tigers 1" };
  }
}
