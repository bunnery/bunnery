import {
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WsException,
} from "@nestjs/websockets";

/** The rooms there are, and how many people each one holds. */
const rooms = new Map([
  ["lobby", 100],
  ["attic", 0],
]);

@WebSocketGateway({ path: "/rooms" })
export class RoomsGateway {
  @SubscribeMessage("join")
  join(@MessageBody() room: string) {
    const places = rooms.get(room);
    if (places === undefined) {
      throw new WsException(`There is no room ${room}`);
    }
    if (places === 0) {
      throw new WsException({ code: "ROOM_FULL", room });
    }
    return { event: "joined", data: room };
  }

  @SubscribeMessage("crash")
  crash(): never {
    throw new Error("a bug, with details for the log only");
  }
}
