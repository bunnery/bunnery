import type { BunNestWebSocketClient } from "@bunnery/nest";
import type { WsResponse } from "@nestjs/websockets";
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from "@nestjs/websockets";

/** How many of each client's messages run now, and the most there ever were. */
const running = new WeakMap<
  BunNestWebSocketClient,
  { now: number; most: number }
>();

@WebSocketGateway({ path: "/work" })
export class WorkGateway {
  // Slow work: 200 ms for each message.
  @SubscribeMessage("work")
  async work(
    @ConnectedSocket() client: BunNestWebSocketClient,
    @MessageBody() id: string,
  ): Promise<WsResponse<{ id: string; mostAtOnce: number }>> {
    const count = running.get(client) ?? { now: 0, most: 0 };
    running.set(client, count);
    count.now++;
    count.most = Math.max(count.most, count.now);
    await Bun.sleep(200);
    count.now--;
    return { event: "done", data: { id, mostAtOnce: count.most } };
  }
}
