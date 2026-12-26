/** A stand-in for socket.io-client's socket. */
type Listener = (...args: unknown[]) => void;

/** One packet on the connection. */
interface Packet {
  type: number;
  id?: number;
  data: unknown[];
}

const EVENT = 2;
const ACK = 3;

export class ChatSocket {
  /** Resolves once the connection is open. */
  readonly ready: Promise<void>;
  private readonly socket: WebSocket;
  private readonly listeners = new Map<string, Listener>();
  private readonly waiting = new Map<number, Listener>();
  private nextId = 1;

  constructor(url: string) {
    this.socket = new WebSocket(url);
    this.ready = new Promise((resolve) => {
      this.socket.addEventListener("open", () => resolve());
    });
    this.socket.addEventListener("message", (message) => {
      const packet = JSON.parse(String(message.data)) as Packet;
      this.receive(packet);
    });
  }

  /** Listens for an event, as socket.on does. */
  on(event: string, listener: Listener) {
    this.listeners.set(event, listener);
  }

  /** Sends an event, as socket.emit does. */
  emit(event: string, ...args: unknown[]) {
    this.send({ type: EVENT, data: [event, ...args] });
  }

  /** Sends an event and waits for its acknowledgement. */
  emitWithAck(event: string, ...args: unknown[]) {
    const id = this.nextId++;
    const data = [event, ...args];
    return new Promise<unknown>((resolve) => {
      this.waiting.set(id, resolve);
      this.send({ type: EVENT, id, data });
    });
  }

  close() {
    this.socket.close();
  }

  private send(packet: Packet) {
    this.socket.send(JSON.stringify(packet));
  }

  private receive(packet: Packet) {
    if (packet.type === ACK && packet.id !== undefined) {
      this.waiting.get(packet.id)?.(packet.data[0]);
      this.waiting.delete(packet.id);
    } else if (packet.type === EVENT) {
      const [event, ...args] = packet.data;
      this.listeners.get(String(event))?.(...args);
    }
  }
}
