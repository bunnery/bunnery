/**
 * The TCP proxy as the test helper first had it, kept as the negative
 * control of `proxies.test.ts`: each chunk is written once, and what the
 * socket does not take is lost.
 */
import type { Socket, TCPSocketListener } from "bun";

/** A TCP proxy that cuts idle connections. */
export interface IdleCuttingProxy {
  /** The port the proxy listens on. */
  readonly port: number;
  /** How many connections it has cut for being idle. */
  readonly cuts: number;
  /** Stops listening and drops every connection. */
  stop: () => void;
}

/** Per client connection: its upstream, the bytes waiting for it, and its idle timer. */
interface Downstream {
  /** The connection to the real server, once open. */
  up?: Socket<UpSocket>;
  /** Bytes the client sent before the upstream connection opened. */
  pending: Uint8Array[];
  /** The idle timer, restarted by bytes either way. */
  timer?: ReturnType<typeof setTimeout>;
}

/** Per upstream connection: the client connection it serves. */
interface UpSocket {
  /** The client connection this one carries bytes for. */
  down: Socket<Downstream>;
}

/**
 * Starts a TCP proxy on an OS-assigned loopback port in front of
 * `host:port`, which cuts a connection once no byte has crossed it, either
 * way, for `idleMs`: both sides see it closed, as behind a load balancer
 * whose idle timeout ran out.
 */
export function idleCuttingProxy(
  host: string,
  port: number,
  options: { idleMs: number },
): IdleCuttingProxy {
  const live = new Set<Socket<Downstream> | Socket<UpSocket>>();
  let cuts = 0;
  const arm = (down: Socket<Downstream>): void => {
    clearTimeout(down.data.timer);
    down.data.timer = setTimeout(() => {
      cuts += 1;
      down.data.up?.terminate();
      down.terminate();
    }, options.idleMs);
  };
  const listener: TCPSocketListener<Downstream> = Bun.listen<Downstream>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(down) {
        down.data = { pending: [] };
        live.add(down);
        arm(down);
        Bun.connect<UpSocket>({
          hostname: host,
          port,
          data: { down },
          socket: {
            open(up) {
              live.add(up);
              down.data.up = up;
              for (const chunk of down.data.pending) {
                up.write(chunk);
              }
              down.data.pending = [];
            },
            data(up, chunk) {
              arm(up.data.down);
              up.data.down.write(chunk);
            },
            close(up) {
              live.delete(up);
              up.data.down.end();
            },
            error(up) {
              up.data.down.end();
            },
          },
        }).catch(() => down.end());
      },
      data(down, chunk) {
        arm(down);
        if (down.data.up) {
          down.data.up.write(chunk);
        } else {
          down.data.pending.push(new Uint8Array(chunk));
        }
      },
      close(down) {
        clearTimeout(down.data.timer);
        live.delete(down);
        down.data.up?.end();
      },
      error(down) {
        down.data.up?.end();
      },
    },
  });
  return {
    port: listener.port,
    get cuts() {
      return cuts;
    },
    stop: () => {
      listener.stop(true);
      for (const socket of live) {
        if ("pending" in (socket.data as object)) {
          clearTimeout((socket.data as Downstream).timer);
        }
        socket.terminate();
      }
      live.clear();
    },
  };
}
