/** Gateways that `@Encrypted()` refuses at start-up, each for one reason. */
import { Encrypted } from "@bunnery/nest/encryption";
import {
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from "@nestjs/websockets";

/** `@Encrypted()` on one message handler: a connection is encrypted as a whole. */
@WebSocketGateway({ path: "/chat" })
export class OneHandlerGateway {
  @SubscribeMessage("say")
  @Encrypted()
  say(@MessageBody() text: string): string {
    return text;
  }
}

/** A plain gateway on `/shared`. */
@WebSocketGateway({ path: "/shared" })
export class PlainSharedGateway {
  @SubscribeMessage("ping")
  ping(): string {
    return "pong";
  }
}

/** An encrypted one on the same path: gateways on one path share their connections. */
@WebSocketGateway({ path: "/shared" })
@Encrypted()
export class SealedSharedGateway {
  @SubscribeMessage("hello")
  hello(): string {
    return "hi";
  }
}

/** A route's option on a gateway: `maxBytes` is for HTTP routes. */
@WebSocketGateway({ path: "/sized" })
@Encrypted({ maxBytes: 1024 })
export class RouteOptionGateway {
  @SubscribeMessage("say")
  say(@MessageBody() text: string): string {
    return text;
  }
}
