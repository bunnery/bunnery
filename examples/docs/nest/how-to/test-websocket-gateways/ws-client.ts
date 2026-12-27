import { z } from "zod";

/** Any JSON value. */
const Json = z.json();
type JsonValue = z.output<typeof Json>;

/** One message from the gateway: its event name and its data. */
const Packet = z.object({ data: z.tuple([z.string(), Json]) });
export type Message = z.output<typeof Packet>["data"];

/** Opens a connection, and keeps every message until a test reads it. */
export async function connect(url: string) {
  const socket = new WebSocket(url);
  const arrived: Message[] = [];
  const waiting: ((message: Message) => void)[] = [];

  socket.addEventListener("message", (event) => {
    const packet = Packet.parse(JSON.parse(String(event.data)));
    const reader = waiting.shift();
    if (reader) reader(packet.data);
    else arrived.push(packet.data);
  });
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });

  return {
    /** The next message, as soon as it arrives. */
    next(): Promise<Message> {
      const early = arrived.shift();
      if (early) return Promise.resolve(early);
      return new Promise((resolve) => waiting.push(resolve));
    },
    /** Sends one event, in the gateway's packet shape. */
    send(event: string, data: JsonValue) {
      const packet = { type: 2, namespace: "/", data: [event, data] };
      socket.send(JSON.stringify(packet));
    },
    /** Closes the connection, and waits until it is closed. */
    async close() {
      const closed = new Promise((resolve) =>
        socket.addEventListener("close", resolve, { once: true }),
      );
      socket.close();
      await closed;
    },
  };
}
