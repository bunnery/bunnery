/**
 * The `tcp` binding's stream framing on its own: the reader rebuilding
 * frames from any split of the stream, the bounded writer over a socket
 * that takes a few bytes at a time, reading paused for a slow consumer, the
 * URL rules, and the same over real sockets: a 64 MiB burst into a paused
 * reader and a half-close that still delivers the last frames.
 */

import type { Socket } from "bun";
import type { FramingSocket } from "../../lib/providers/tcp/socket";
import { describe, expect, it } from "bun:test";
import { Buffer } from "node:buffer";
import {
  FrameInbox,
  FrameReader,
  FrameWriter,
  parseTcpUrl,
  TCP_PREFACE,
} from "../../lib/providers/tcp/socket";

/** A frame of `size` bytes whose bytes say which frame it is. */
function frame(index: number, size = 100): Uint8Array {
  const bytes = new Uint8Array(size);
  new DataView(bytes.buffer).setUint32(0, index);
  bytes.fill(index & 0xff, 4);
  return bytes;
}

/** A stream: the preface, then each frame behind its length. */
function stream(frames: readonly Uint8Array[]): Uint8Array {
  const parts: number[] = [...TCP_PREFACE];
  for (const one of frames) {
    const length = new Uint8Array(4);
    new DataView(length.buffer).setUint32(0, one.length);
    parts.push(...length, ...one);
  }
  return new Uint8Array(parts);
}

/** A socket that takes at most `take` bytes per write, recording them. */
function slowSocket(take: () => number) {
  const written: number[] = [];
  const state = { paused: false, terminated: false };
  const socket: FramingSocket = {
    write: (data) => {
      const n = Math.min(take(), data.length);
      written.push(...data.subarray(0, n));
      return n;
    },
    shutdown: () => {},
    end: () => {},
    terminate: () => {
      state.terminated = true;
    },
    pause: () => {
      state.paused = true;
    },
    resume: () => {
      state.paused = false;
    },
  };
  return { socket, written, state };
}

describe("FrameReader", () => {
  const frames = [frame(1, 64), frame(2, 300), frame(3, 64_000), frame(4, 80)];
  const bytes = stream(frames);

  it("rebuilds the same frames however the stream is split", () => {
    for (const size of [
      1,
      2,
      3,
      4,
      5,
      7,
      8,
      9,
      12,
      13,
      64,
      1000,
      bytes.length,
    ]) {
      const reader = new FrameReader(1 << 20);
      const out: Uint8Array[] = [];
      for (let offset = 0; offset < bytes.length; offset += size) {
        out.push(...reader.push(bytes.subarray(offset, offset + size)));
      }
      expect(reader.failed, `split ${size}`).toBeUndefined();
      expect(out.map((f) => Buffer.from(f).toString("hex"))).toEqual(
        frames.map((f) => Buffer.from(f).toString("hex")),
      );
    }
  });

  it("refuses another protocol's preface", () => {
    const reader = new FrameReader(1 << 20);
    expect(reader.push(new TextEncoder().encode("GET / HTTP/1.1\r\n"))).toEqual(
      [],
    );
    expect(reader.failed).toBe("preface");
    // Nothing is read after a refusal.
    expect(reader.push(bytes)).toEqual([]);
  });

  it("refuses a length over the bound before reading the frame, and one too small for a frame", () => {
    const big = new FrameReader(1_000);
    expect(big.push(stream([frame(1, 1_001)]).subarray(0, 12))).toEqual([]);
    expect(big.failed).toBe("too-large");
    // The control: at the bound it is read.
    const fits = new FrameReader(1_000);
    expect(fits.push(stream([frame(1, 1_000)]))).toHaveLength(1);
    const small = new FrameReader(1_000);
    small.push(stream([frame(1, 63)]));
    expect(small.failed).toBe("too-small");
  });

  it("reads a length above 2^31 as unsigned, and refuses it", () => {
    const reader = new FrameReader(16 << 20);
    reader.push(new Uint8Array([...TCP_PREFACE, 0x80, 0, 0, 0x40]));
    expect(reader.failed).toBe("too-large");
  });
});

describe("FrameWriter", () => {
  it("writes what the socket takes, keeps the rest for drain, and keeps the order", () => {
    let budget = 10;
    const { socket, written } = slowSocket(() => {
      const n = budget;
      budget = 0;
      return n;
    });
    const writer = new FrameWriter(socket, 1 << 20);
    writer.preface();
    const frames = [frame(1, 64), frame(2, 70_000), frame(3, 64)];
    for (const one of frames) {
      writer.send(one);
    }
    // The preface went out whole (8 of the 10 bytes the socket offered).
    expect(writer.buffered).toBe(stream(frames).length - 8);
    while (writer.buffered > 0) {
      budget = 333;
      writer.drain();
    }
    expect(Buffer.from(written).equals(Buffer.from(stream(frames)))).toBe(true);
  });

  it("resolves flushed() once drained, and sends a frame larger than the bound when nothing waits", async () => {
    let budget = 0;
    const { socket, written } = slowSocket(() => budget);
    const writer = new FrameWriter(socket, 1_000);
    writer.send(frame(1, 600));
    expect(writer.buffered).toBe(604);
    let flushed = false;
    const done = writer.flushed().then(() => {
      flushed = true;
    });
    await Bun.sleep(1);
    expect(flushed).toBe(false);
    budget = 10_000;
    writer.drain();
    await done;
    expect(written).toHaveLength(604);
    writer.send(frame(2, 2_000));
    expect(writer.buffered).toBe(0);
  });

  it("ends the connection once the queue would pass its bound, writing none of the frame: a numbered session cannot skip one", async () => {
    const { socket, written, state } = slowSocket(() => 0);
    const writer = new FrameWriter(socket, 1_000);
    writer.send(frame(1, 600));
    expect(state.terminated).toBe(false);
    expect(() => writer.send(frame(2, 600))).toThrow(
      "outbound queue is full (604 bytes waiting, at most 1000)",
    );
    expect(state.terminated).toBe(true);
    expect(written).toHaveLength(0);
    expect(writer.buffered).toBe(0);
    await writer.flushed();
    expect(() => writer.send(frame(3, 64))).toThrow("closed");
  });

  it("ends the connection when a write throws, in send or in drain: nothing more goes on a stream that may hold part of a frame", () => {
    for (const where of ["send", "drain"] as const) {
      let calls = 0;
      const { socket, written, state } = slowSocket(() => 0);
      const write = socket.write;
      socket.write = (data) => {
        calls += 1;
        if (calls === 2) {
          throw new Error("the socket refused the write");
        }
        return where === "send" ? data.length : write(data);
      };
      const writer = new FrameWriter(socket, 100_000);
      writer.send(frame(1, 64));
      if (where === "send") {
        expect(() => writer.send(frame(2, 64))).toThrow(
          "the socket refused the write",
        );
      } else {
        writer.drain();
      }
      expect(state.terminated, where).toBe(true);
      expect(writer.buffered, where).toBe(0);
      expect(() => writer.send(frame(3, 64)), where).toThrow("closed");
      expect(written, where).toHaveLength(0);
    }
  });

  it("rejects every send once closed", () => {
    const { socket } = slowSocket(() => 0);
    const writer = new FrameWriter(socket, 1_000);
    writer.send(frame(1, 64));
    writer.close();
    expect(writer.buffered).toBe(0);
    expect(() => writer.send(frame(2, 64))).toThrow("closed");
  });
});

describe("FrameInbox", () => {
  it("pauses the socket past its high water and resumes it below half", async () => {
    const { socket, state } = slowSocket(() => 0);
    const inbox = new FrameInbox(socket, 250);
    inbox.push([frame(1), frame(2)]);
    expect(state.paused).toBe(false);
    inbox.push([frame(3)]);
    expect(state.paused).toBe(true);
    const iterator = inbox[Symbol.asyncIterator]();
    await iterator.next();
    expect(state.paused).toBe(true);
    await iterator.next();
    expect(state.paused).toBe(false);
    inbox.end();
    expect((await iterator.next()).done).toBe(false);
    expect((await iterator.next()).done).toBe(true);
  });
});

describe("parseTcpUrl", () => {
  it("reads the three schemes, defaults the port, and says which are confidential", () => {
    const read = (url: string) => {
      const parsed = parseTcpUrl(url);
      return parsed.ok ? parsed.endpoint : parsed.reason;
    };
    expect(read("tcp+tls://exec.internal")).toMatchObject({
      scheme: "tcp+tls",
      hostname: "exec.internal",
      port: 7443,
      label: "tcp+tls://exec.internal:7443",
      confidential: true,
    });
    expect(read("tcp://10.0.0.5:9000")).toMatchObject({
      scheme: "tcp",
      port: 9000,
      confidential: false,
    });
    expect(read("tcp://127.0.0.1:9000")).toMatchObject({ confidential: true });
    expect(read("tcp://[::1]:9000")).toMatchObject({
      hostname: "::1",
      confidential: true,
    });
    expect(read("unix:///run/executor.sock")).toMatchObject({
      scheme: "unix",
      path: "/run/executor.sock",
      confidential: true,
    });
  });

  it("refuses what it cannot dial", () => {
    for (const [url, reason] of [
      ["https://exec.example.com", "scheme must be tcp+tls:, tcp: or unix:"],
      ["tcp://user:pw@exec.internal:1", "credentials"],
      ["tcp://exec.internal:1/jobs", "has no path"],
      ["tcp://exec.internal:1?x=1", "no query"],
      ["unix://host/run/x.sock", "names a path"],
      ["unix:///", "needs the socket's path"],
      ["unix:///%00abstract", "needs the socket's path"],
      ["not a url", "not a URL"],
    ] as const) {
      const parsed = parseTcpUrl(url);
      expect(parsed.ok ? "accepted" : parsed.reason, url).toContain(reason);
    }
  });
});

describe("over real sockets", () => {
  it("a 64 MiB burst into a paused reader: the queue never holds more than 4 MiB, the first frame past it ends the connection, and what arrived is in order with no gap", async () => {
    const received: Uint8Array[] = [];
    const reader = new FrameReader(1 << 20);
    let serverSocket: Socket<undefined> | undefined;
    const opened = Promise.withResolvers<void>();
    const closed = Promise.withResolvers<void>();
    const listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open(socket) {
          serverSocket = socket;
          socket.pause();
          opened.resolve();
        },
        data(_socket, chunk) {
          received.push(...reader.push(chunk));
        },
        close() {
          closed.resolve();
        },
      },
    });
    let writer!: FrameWriter;
    const client = await Bun.connect({
      hostname: "127.0.0.1",
      port: listener.port,
      socket: {
        data() {},
        drain() {
          writer.drain();
        },
      },
    });
    writer = new FrameWriter(client, 4 * 1024 * 1024);
    writer.preface();
    await opened.promise;
    const MiB = 1024 * 1024;
    let accepted = 0;
    let most = 0;
    const errors: string[] = [];
    for (let index = 0; index < 64; index += 1) {
      try {
        writer.send(frame(index, MiB));
        accepted += 1;
        most = Math.max(most, writer.buffered);
      } catch (error) {
        errors.push((error as Error).message);
      }
    }
    expect(accepted).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(4 * MiB + 4);
    expect(errors[0]).toContain("outbound queue is full");
    expect(errors.slice(1).every((message) => message.includes("closed"))).toBe(
      true,
    );
    expect(errors).toHaveLength(64 - accepted);
    serverSocket!.resume();
    await closed.promise;
    // Whatever reached the reader before the end is a prefix, in order.
    expect(received.length).toBeLessThanOrEqual(accepted);
    expect(received.map((f) => new DataView(f.buffer).getUint32(0))).toEqual(
      Array.from({ length: received.length }, (_, index) => index),
    );
    listener.stop(true);
  }, 20_000);

  it("a half-close (shutdown()) still delivers the frames written before it", async () => {
    const got: Uint8Array[] = [];
    const reader = new FrameReader(1 << 20);
    const ended = Promise.withResolvers<void>();
    const listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open(socket) {
          const writer = new FrameWriter(socket, 4 << 20);
          writer.preface();
          for (let index = 0; index < 50; index += 1) {
            writer.send(frame(index, 20_000));
          }
          void writer.flushed().then(() => socket.shutdown());
          socket.data = writer as never;
        },
        drain(socket) {
          (socket.data as unknown as FrameWriter).drain();
        },
        data() {},
      },
    });
    const client = await Bun.connect({
      hostname: "127.0.0.1",
      port: listener.port,
      socket: {
        data(_socket, chunk) {
          got.push(...reader.push(chunk));
        },
        end(socket) {
          ended.resolve();
          socket.end();
        },
      },
    });
    await ended.promise;
    expect(got).toHaveLength(50);
    client.terminate();
    listener.stop(true);
  });
});
