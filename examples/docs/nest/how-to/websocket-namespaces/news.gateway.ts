import type { WsResponse } from "@nestjs/websockets";
import { SubscribeMessage, WebSocketGateway } from "@nestjs/websockets";

@WebSocketGateway({ path: "/ws", namespace: "news" })
export class NewsGateway {
  @SubscribeMessage("latest")
  latest(): WsResponse<string> {
    return { event: "headline", data: "The library opens on Sunday" };
  }
}
