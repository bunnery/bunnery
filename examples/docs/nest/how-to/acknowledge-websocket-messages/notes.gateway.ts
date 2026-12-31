import type { WsAckFunction } from "@bunnery/nest";
import type { WsResponse } from "@nestjs/websockets";
import {
  Ack,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from "@nestjs/websockets";
import { of } from "rxjs";

@WebSocketGateway({ path: "/notes" })
export class NotesGateway {
  private readonly notes: string[] = [];

  // The value it returns is the acknowledgement.
  @SubscribeMessage("add")
  add(@MessageBody() text: string) {
    this.notes.push(text);
    return { id: this.notes.length };
  }

  // A Promise is waited for, then sent.
  @SubscribeMessage("count")
  async count() {
    await Bun.sleep(10); // as if it asked a database
    return { count: this.notes.length };
  }

  // An Observable's first value is the acknowledgement.
  @SubscribeMessage("first")
  first() {
    return of({ first: this.notes[0] ?? null });
  }

  // With @Ack(), the method answers when it is ready.
  @SubscribeMessage("save")
  save(@Ack() ack: WsAckFunction) {
    setTimeout(() => ack({ saved: this.notes.length }), 10);
  }

  // A WsResponse is an event sent back, not an acknowledgement.
  @SubscribeMessage("list")
  list(): WsResponse<string[]> {
    return { event: "notes", data: this.notes };
  }
}
