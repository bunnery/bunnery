/**
 * A lossy network for datagram tests, seeded so a failing run reproduces:
 * each datagram is dropped, sent twice, or held back behind later ones, by
 * chance. Two shapes:
 *
 * - {@link lossyWire}: in-process, between two handlers (a channel test);
 * - {@link lossyUdpProxy}: a real UDP proxy between a dialler and a
 *   server, which also lets a test rebind the dialler's side to a new port
 *   (a NAT rebinding) and cut the path.
 *
 * The seed comes from `DATAGRAM_LOSS_SEED` when set, and is printed.
 */

import { Buffer } from "node:buffer";

/** How the network misbehaves: each a chance from 0 to 1. */
export interface LossProfile {
  /** A datagram is dropped. */
  readonly loss?: number;
  /** A datagram is delivered twice. */
  readonly duplicate?: number;
  /** A datagram is held back and delivered after the next few. */
  readonly reorder?: number;
}

/** A small seeded generator (mulberry32). */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** The seed of this run: `DATAGRAM_LOSS_SEED`, or a fresh one, printed. */
export function lossSeed(label: string): number {
  const fixed = Number(process.env.DATAGRAM_LOSS_SEED);
  const seed = Number.isInteger(fixed)
    ? fixed
    : Math.floor(Math.random() * 1_000_000);
  console.log(`${label}: DATAGRAM_LOSS_SEED=${seed}`);
  return seed;
}

/** What one side of a {@link lossyWire} delivers to. */
export type DatagramHandler = (datagram: Uint8Array) => void | Promise<void>;

/** Counts of what the network did. */
export interface LossCounts {
  sent: number;
  dropped: number;
  duplicated: number;
  reordered: number;
}

/**
 * A misbehaving one-way path: `send` decides each datagram's fate and
 * delivers it to `deliver`, one at a time and never inside the call.
 */
export class LossyPath {
  readonly counts: LossCounts = {
    sent: 0,
    dropped: 0,
    duplicated: 0,
    reordered: 0,
  };
  /** Whether the path is cut: everything dropped. */
  cut = false;
  /** The profile, changeable mid-test. */
  profile: LossProfile;
  readonly #random: () => number;
  readonly #deliver: (datagram: Uint8Array) => void;
  readonly #held: Uint8Array[] = [];

  constructor(
    profile: LossProfile,
    random: () => number,
    deliver: (datagram: Uint8Array) => void,
  ) {
    this.profile = profile;
    this.#random = random;
    this.#deliver = deliver;
  }

  /** Sends one datagram down the path. */
  send(datagram: Uint8Array): void {
    this.counts.sent += 1;
    const copy = datagram.slice();
    if (this.cut || this.#random() < (this.profile.loss ?? 0)) {
      this.counts.dropped += 1;
      return;
    }
    if (this.#random() < (this.profile.reorder ?? 0)) {
      this.counts.reordered += 1;
      this.#held.push(copy);
      // Released behind the next datagram, or after a moment if none comes.
      setTimeout(() => this.#release(), 5);
      return;
    }
    this.#deliver(copy);
    if (this.#random() < (this.profile.duplicate ?? 0)) {
      this.counts.duplicated += 1;
      this.#deliver(copy.slice());
    }
    this.#release();
  }

  /** Delivers what was held back. */
  #release(): void {
    while (this.#held.length > 0) {
      this.#deliver(this.#held.shift()!);
    }
  }
}

/**
 * Two in-process paths between `a` and `b`, each delivering its datagrams
 * to the handler one at a time, in a queue, as a socket's reader would.
 */
export function lossyWire(
  profile: LossProfile,
  seed: number,
): {
  toB: LossyPath;
  toA: LossyPath;
  onA: (handler: DatagramHandler) => void;
  onB: (handler: DatagramHandler) => void;
} {
  const random = seeded(seed);
  const queue = (): {
    push: (datagram: Uint8Array) => void;
    on: (handler: DatagramHandler) => void;
  } => {
    let handler: DatagramHandler | undefined;
    const waiting: Uint8Array[] = [];
    let running = false;
    const run = async (): Promise<void> => {
      if (running || handler === undefined) {
        return;
      }
      running = true;
      while (waiting.length > 0) {
        await handler(waiting.shift()!);
      }
      running = false;
    };
    return {
      push: (datagram) => {
        waiting.push(datagram);
        queueMicrotask(() => void run());
      },
      on: (next) => {
        handler = next;
        void run();
      },
    };
  };
  const a = queue();
  const b = queue();
  return {
    toB: new LossyPath(profile, random, b.push),
    toA: new LossyPath(profile, random, a.push),
    onA: a.on,
    onB: b.on,
  };
}

/** A UDP socket as Bun gives it, as the proxy uses it. */
interface ProxySocket {
  readonly port: number;
  send: (data: Uint8Array, port: number, address: string) => boolean;
  close: () => void;
}

/**
 * A real UDP proxy on 127.0.0.1: the dialler sends to its `port`, it
 * forwards to the server through an upstream socket, and the answers come
 * back the same way, each direction through a {@link LossyPath}.
 * {@link rebind} moves the upstream side to a new socket, as a NAT that
 * forgot the flow would; {@link cut} drops everything both ways.
 */
export async function lossyUdpProxy(
  server: { hostname: string; port: number },
  profile: LossProfile,
  seed: number,
): Promise<{
  readonly port: number;
  readonly up: LossyPath;
  readonly down: LossyPath;
  rebind: () => Promise<void>;
  cut: (cut: boolean) => void;
  /** Sends to the server at `port` from now on: a server that lost its sessions in the old one's place. */
  retarget: (port: number) => void;
  /** Delivers `datagram` to the dialler, past the losses. */
  inject: (datagram: Uint8Array) => void;
  /** The hellos the dialler sent (HANDSHAKE datagrams of 1,200 bytes or more), resends of one counted once. */
  helloCount: () => number;
  /** The RESET datagrams the server sent. */
  resetCount: () => number;
  /** The connection id of the dialler's last datagram. */
  lastConnId: () => Uint8Array | undefined;
  close: () => void;
}> {
  const random = seeded(seed);
  let client: { port: number; address: string } | undefined;
  const hellos = new Set<string>();
  let resets = 0;
  let lastConnId: Uint8Array | undefined;
  let front: ProxySocket | undefined;
  let upstream: ProxySocket | undefined;
  const down = new LossyPath(profile, random, (datagram) => {
    if (datagram.length >= 4 && datagram[3] === 0x08) {
      resets += 1;
    }
    if (client !== undefined) {
      front?.send(datagram, client.port, client.address);
    }
  });
  const target = { port: server.port };
  const up = new LossyPath(profile, random, (datagram) => {
    upstream?.send(datagram, target.port, server.hostname);
  });
  const openUpstream = async (): Promise<ProxySocket> =>
    (await Bun.udpSocket({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data: (_socket, data) => down.send(new Uint8Array(data)),
        // A port-unreachable (the server not listening yet) is loss.
        error: () => {},
      },
    })) as unknown as ProxySocket;
  upstream = await openUpstream();
  front = (await Bun.udpSocket({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data: (_socket, data, port, address) => {
        client = { port, address };
        const bytes = new Uint8Array(data);
        if (bytes.length >= 12) {
          lastConnId = bytes.slice(4, 12);
          if ((bytes[3]! & 0x04) !== 0 && bytes.length >= 1200) {
            hellos.add(Buffer.from(bytes.subarray(4, 12)).toString("hex"));
          }
        }
        up.send(bytes);
      },
      error: () => {},
    },
  })) as unknown as ProxySocket;
  return {
    port: front.port,
    up,
    down,
    rebind: async () => {
      const old = upstream;
      upstream = await openUpstream();
      old?.close();
    },
    cut: (cut) => {
      up.cut = cut;
      down.cut = cut;
    },
    retarget: (port) => {
      target.port = port;
    },
    inject: (datagram) => {
      if (client !== undefined) {
        front?.send(datagram, client.port, client.address);
      }
    },
    helloCount: () => hellos.size,
    resetCount: () => resets,
    lastConnId: () => lastConnId,
    close: () => {
      front?.close();
      upstream?.close();
    },
  };
}
