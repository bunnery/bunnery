import type { BunNestWebSocketClient } from "@bunnery/nest";
import type { User } from "./user.interface";
import { WebSocketGateway } from "@nestjs/websockets";

type Client = BunNestWebSocketClient<User>;

@WebSocketGateway({ path: "/chat" })
export class ChatGateway {
  handleConnection(client: Client) {
    const user = client.data.custom; // set by onUpgrade
    if (user) client.emit("welcome", `Hello, ${user.name}`);
  }
}
