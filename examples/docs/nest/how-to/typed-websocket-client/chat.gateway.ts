import type { TypedSocket } from "@bunnery/nest";
import type { z } from "zod";
import {
  Emits,
  ValidateMessage,
  ValidationExceptionFilter,
} from "@bunnery/nest";
import { UseFilters } from "@nestjs/common";
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from "@nestjs/websockets";
import { chatEmits, Say, SayAck } from "./chat.shared";

/** A connection, typed by what the gateway may send on it. */
type ChatSocket = TypedSocket<typeof chatEmits>;

@WebSocketGateway({ path: "/chat" })
@UseFilters(ValidationExceptionFilter)
@Emits(chatEmits)
export class ChatGateway {
  @SubscribeMessage("say")
  @ValidateMessage(Say, { ack: SayAck })
  say(
    @MessageBody() message: z.output<typeof Say>,
    @ConnectedSocket() socket: ChatSocket,
  ) {
    socket.emit("said", { from: "ada", text: message.text });
    return { saved: true as const };
  }
}
