/** The support gateway, encrypted, served behind a proxy that changes the path. */
import type { BunNestWebSocketClient } from "@bunnery/nest";
import { Emits } from "@bunnery/nest";
import { Encrypted } from "@bunnery/nest/encryption";
import { WebSocketGateway } from "@nestjs/websockets";
import { sends } from "../support/support.dto";
import { PlainSupportGateway } from "../support/support.gateway";
import { ClientsLog } from "./proxied.service";

@WebSocketGateway({ path: "/support" })
@Encrypted()
@Emits(sends)
export class ProxiedSupportGateway extends PlainSupportGateway {
  constructor(private readonly log: ClientsLog) {
    super();
  }

  override handleConnection(client: BunNestWebSocketClient) {
    this.log.connected++;
    this.log.pings.push({
      // Data in a ping would leave in plain text, so it is refused.
      withData: ClientsLog.outcome(() => client.ping("marker in a ping")),
      without: ClientsLog.outcome(() => client.ping()),
    });
    super.handleConnection(client);
  }
}
