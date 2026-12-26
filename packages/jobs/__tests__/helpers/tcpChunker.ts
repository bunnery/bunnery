import type { Socket, TCPSocketListener } from "bun";

/**
 * A TCP relay that hands each direction's bytes on in small pieces, one
 * piece per turn of the event loop, and records them: a stream that keeps
 * no message boundaries, at its worst. A test can also change a byte on its
 * way (`tamper`) or cut every connection (`cut`).
 */
export interface TcpChunker {
  /** The port it listens on. */
  readonly port: number;
  /** Connections accepted, in total. */
  readonly accepted: number;
  /** Every byte the clients sent, per connection, in order. */
  readonly fromClient: Uint8Array[][];
  /** Every byte the server sent, per connection, in order. */
  readonly fromServer: Uint8Array[][];
  /** Drops every live connection. */
  cut: () => void;
  /** Stops listening and drops every connection. */
  stop: () => void;
}

/** Options for {@link startTcpChunker}. */
export interface TcpChunkerOptions {
  /** The address to listen on. Default `127.0.0.1`. */
  hostname?: string;
  /** The server's host. */
  host: string;
  /** The server's port. */
  port: number;
  /** The largest piece handed on at once. Default 7 bytes. */
  chunkBytes?: number;
  /**
   * Changes bytes on their way: called with the direction, the connection's
   * index and the offset of the piece in that direction's stream; returns
   * the bytes to send on.
   */
  tamper?: (
    from: "client" | "server",
    connection: number,
    offset: number,
    bytes: Uint8Array,
  ) => Uint8Array;
}

/** One side of a relayed connection. */
interface Side {
  /** The other side's socket, once open. */
  peer?: Socket<Side>;
  /** Bytes for the peer, not yet handed on. */
  queue: Uint8Array[];
  /** Whether a pump is scheduled. */
  pumping: boolean;
  /** Bytes this side has received so far. */
  offset: number;
  /** Which connection this is. */
  index: number;
  /** Which direction this side reads. */
  from: "client" | "server";
  /** Set once this side has closed. */
  closed: boolean;
}

/** Starts a chunking relay on an OS-assigned port in front of `host:port`. */
export function startTcpChunker(options: TcpChunkerOptions): TcpChunker {
  const chunkBytes = options.chunkBytes ?? 7;
  const fromClient: Uint8Array[][] = [];
  const fromServer: Uint8Array[][] = [];
  const live = new Set<Socket<Side>>();
  let accepted = 0;

  const pump = (side: Side): void => {
    if (side.pumping) {
      return;
    }
    side.pumping = true;
    setImmediate(function step() {
      const peer = side.peer;
      const head = side.queue[0];
      if (peer === undefined || head === undefined) {
        side.pumping = false;
        return;
      }
      const piece = head.subarray(0, chunkBytes);
      const written = peer.write(piece);
      if (written <= 0) {
        // Wait for the peer's drain, then go on.
        side.pumping = false;
        return;
      }
      if (written >= head.length) {
        side.queue.shift();
      } else {
        side.queue[0] = head.subarray(written);
      }
      setImmediate(step);
    });
  };

  const take = (side: Side, chunk: Uint8Array): void => {
    const copy = new Uint8Array(chunk);
    const bytes =
      options.tamper?.(side.from, side.index, side.offset, copy) ?? copy;
    side.offset += copy.length;
    (side.from === "client" ? fromClient : fromServer)[side.index]!.push(
      new Uint8Array(bytes),
    );
    side.queue.push(bytes);
    pump(side);
  };

  const listener: TCPSocketListener<Side> = Bun.listen<Side>({
    hostname: options.hostname ?? "127.0.0.1",
    port: 0,
    socket: {
      open(down) {
        const index = accepted;
        accepted += 1;
        fromClient.push([]);
        fromServer.push([]);
        down.data = {
          queue: [],
          pumping: false,
          offset: 0,
          index,
          from: "client",
          closed: false,
        };
        live.add(down);
        void Bun.connect<Side>({
          hostname: options.host,
          port: options.port,
          data: {
            peer: down,
            queue: [],
            pumping: false,
            offset: 0,
            index,
            from: "server",
            closed: false,
          },
          socket: {
            open(up) {
              live.add(up);
              down.data.peer = up;
              pump(down.data);
            },
            data(up, chunk) {
              take(up.data, chunk);
            },
            drain(up) {
              pump(down.data);
              void up;
            },
            close(up) {
              up.data.closed = true;
              live.delete(up);
              down.end();
            },
            error(up) {
              up.end();
            },
            connectError() {
              down.end();
            },
          },
        }).catch(() => down.end());
      },
      data(down, chunk) {
        take(down.data, chunk);
      },
      drain(down) {
        const up = down.data.peer;
        if (up !== undefined) {
          pump(up.data);
        }
      },
      close(down) {
        down.data.closed = true;
        live.delete(down);
        down.data.peer?.end();
      },
      error(down) {
        down.end();
      },
    },
  });

  return {
    port: listener.port,
    get accepted() {
      return accepted;
    },
    fromClient,
    fromServer,
    cut: () => {
      for (const socket of live) {
        socket.terminate();
      }
    },
    stop: () => {
      listener.stop(true);
      for (const socket of live) {
        socket.terminate();
      }
    },
  };
}

/** One direction's recorded bytes, joined. */
export function joined(pieces: readonly Uint8Array[]): Uint8Array {
  const total = pieces.reduce((sum, piece) => sum + piece.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const piece of pieces) {
    out.set(piece, offset);
    offset += piece.length;
  }
  return out;
}

/** Splits a recorded stream into its preface and frames (no length prefixes). */
export function framesOf(stream: Uint8Array): {
  preface: Uint8Array;
  frames: Uint8Array[];
} {
  const preface = stream.subarray(0, 8);
  const frames: Uint8Array[] = [];
  let offset = 8;
  while (offset + 4 <= stream.length) {
    const length = new DataView(
      stream.buffer,
      stream.byteOffset + offset,
    ).getUint32(0);
    if (offset + 4 + length > stream.length) {
      break;
    }
    frames.push(stream.subarray(offset + 4, offset + 4 + length));
    offset += 4 + length;
  }
  return { preface, frames };
}
