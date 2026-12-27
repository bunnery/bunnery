import { Emits, ValidateMessage } from "@bunnery/nest";
import {
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from "@nestjs/websockets";
import { z } from "zod";

/** What a visitor sends to say something. */
const Say = z.object({ text: z.string().min(1) });
/** The answer to "say". */
const SayAck = z.object({ ok: z.boolean() });
/** What every visitor in the room receives. */
const Said = z.object({ by: z.string(), text: z.string() });

@WebSocketGateway({ path: "/chat" })
@Emits({ said: Said })
export class ChatGateway {
  @SubscribeMessage("say")
  @ValidateMessage(Say, { ack: SayAck })
  say(@MessageBody() message: z.output<typeof Say>) {
    return { ok: message.text.length > 0 };
  }
}
