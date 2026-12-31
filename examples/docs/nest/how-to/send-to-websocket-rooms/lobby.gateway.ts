import type {
  BunNestWebSocketClient,
  BunWebSocketServerType,
} from "@bunnery/nest";
import type { Seat } from "./room.interface";
import { MessageEventTypes } from "@bunnery/nest";
import { SubscribeMessage, WebSocketGateway } from "@nestjs/websockets";

type Client = BunNestWebSocketClient<Seat>;
type Server = BunWebSocketServerType<Seat>;

@WebSocketGateway({ path: "/lobby" })
export class LobbyGateway {
  private server: Server | undefined;

  handleConnection(client: Client, server: Server) {
    this.server = server;
    client.subscribe(client.data.custom.room);
  }

  @SubscribeMessage("say")
  say(client: Client, text: string) {
    this.announce(client.data.custom.room, text);
  }

  /** Sends one event to everyone in a room. */
  announce(room: string, text: string) {
    const packet = JSON.stringify({
      type: MessageEventTypes.EVENT,
      namespace: "/lobby",
      data: ["said", text],
    });
    this.server?.publish(room, packet);
  }
}
