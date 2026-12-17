/** Two gateways that do the same. The decorator on the second is the only difference. */
import type { SayDto } from "./support.dto";
import type { BunNestWebSocketClient } from "@bunnery/nest";
import { Emits, ValidateMessage } from "@bunnery/nest";
import { Encrypted } from "@bunnery/nest/encryption";
import {
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from "@nestjs/websockets";
import { say, sends } from "./support.dto";

/** A gateway that everybody on the way can read. */
@WebSocketGateway({ path: "/support/plain" })
@Emits(sends)
export class PlainSupportGateway {
  /** How many clients `handleConnection` saw. */
  connected = 0;

  handleConnection(client: BunNestWebSocketClient) {
    this.connected++;
    client.subscribe("everyone");
    client.emit("news", { text: "marker welcome" });
  }

  @SubscribeMessage("say")
  @ValidateMessage(say)
  answer(@MessageBody() { text }: SayDto) {
    return { event: "said", data: { text: `we got: ${text}` } };
  }
}

/** The same, with every connection encrypted as a whole. */
@WebSocketGateway({ path: "/support" })
@Encrypted()
@Emits(sends)
export class SupportGateway extends PlainSupportGateway {}
