import { z } from "zod";

/** Any JSON value. */
const Json = z.json();
type JsonValue = z.output<typeof Json>;

/** A stand-in for socket.io-client's socket. */
type Listener = (...args: JsonValue[]) => void;

/** One packet on the connection. */
const Packet = z.object({
  type: z.number(),
  id: z.number().optional(),
  data: z.array(Json),
});

const EVENT = 2;
const ACK = 3;

export class ChatSocket {
  /** Resolves once the connection is open. */
  readonly ready: Promise<void>;
  private readonly socket: WebSocket;
  private readonly listeners = new Map<string, Listener>();
  private readonly waiting = new Map<number, (reply: JsonValue) => void>();
  private nextId = 1;

  constructor(url: string) {
    this.socket = new WebSocket(url);
    this.ready = new Promise((resolve) => {
      this.socket.addEventListener("open", () => resolve());
    });
    this.socket.addEventListener("message", (message) => {
      this.receive(Packet.parse(JSON.parse(String(message.data))));
    });
  }

  /** Listens for an event, as socket.on does. */
  on(event: string, listener: Listener) {
    this.listeners.set(event, listener);
  }

  /** Sends an event, as socket.emit does. */
  emit(event: string, ...args: JsonValue[]) {
    this.send({ type: EVENT, data: [event, ...args] });
  }

  /** Sends an event and waits for its acknowledgement. */
  emitWithAck(event: string, ...args: JsonValue[]) {
    const id = this.nextId++;
    const data = [event, ...args];
    return new Promise<JsonValue>((resolve) => {
      this.waiting.set(id, resolve);
      this.send({ type: EVENT, id, data });
    });
  }

  close() {
    this.socket.close();
  }

  private send(packet: z.input<typeof Packet>) {
    this.socket.send(JSON.stringify(packet));
  }

  private receive(packet: z.output<typeof Packet>) {
    if (packet.type === ACK && packet.id !== undefined) {
      this.waiting.get(packet.id)?.(packet.data[0] ?? null);
      this.waiting.delete(packet.id);
    } else if (packet.type === EVENT) {
      const [event, ...args] = packet.data;
      this.listeners.get(String(event))?.(...args);
    }
  }
}
