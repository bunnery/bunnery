import type { BunWebSocketServerType } from "@bunnery/nest";
import type { WsResponse } from "@nestjs/websockets";
import {
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";

// A server of its own, on port 4000: keep it off the public network.
@WebSocketGateway(4000)
export class AdminGateway {
  /** The gateway's own server. */
  @WebSocketServer()
  server: BunWebSocketServerType | undefined;

  @SubscribeMessage("stats")
  stats(): WsResponse<{ port: number | undefined }> {
    return { event: "stats", data: { port: this.server?.port } };
  }
}
