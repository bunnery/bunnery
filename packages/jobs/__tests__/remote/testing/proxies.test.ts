/**
 * The shipped TCP fake passes every byte, in order, however slowly the far
 * side reads: a socket write may take part of a chunk, and the proxy keeps
 * the rest for `drain`. The control is the first version of the helper,
 * which wrote each chunk once and ignored what the socket did not take.
 */
import type { Socket } from "bun";
import { afterEach, describe, expect, it } from "bun:test";
import { connect } from "node:net";
import { idleCuttingProxy as helperProxy } from "./fixtures/naive-tcp-proxy";
import { idleCuttingProxy } from "../../../lib/remote/testing/proxies";

/** 24 MiB: well past what the kernel buffers on loopback. */
const TOTAL = 24 * 1024 * 1024;

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) {
    stop();
  }
});

/** A server that writes `TOTAL` numbered bytes to each connection, honouring drain, then ends it. */
function source(): number {
  const block = new Uint8Array(64 * 1024).map((_, i) => i % 251);
  const listener = Bun.listen<{ sent: number }>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(socket) {
        socket.data = { sent: 0 };
        pump(socket);
      },
      drain: (socket) => pump(socket),
      data() {},
    },
  });
  function pump(socket: Socket<{ sent: number }>): void {
    while (socket.data.sent < TOTAL) {
      const offset = socket.data.sent % block.byteLength;
      const chunk = block.subarray(offset);
      const written = socket.write(chunk);
      socket.data.sent += Math.max(0, written);
      if (written < chunk.byteLength) {
        return;
      }
    }
    socket.end();
  }
  stops.push(() => listener.stop(true));
  return listener.port;
}

/** Reads everything from `port` after holding off for a while: how many bytes arrived, and whether in order. */
async function readSlowly(
  port: number,
): Promise<{ bytes: number; ordered: boolean }> {
  return await new Promise((resolve) => {
    let bytes = 0;
    let ordered = true;
    const socket = connect({ host: "127.0.0.1", port });
    socket.pause();
    setTimeout(() => socket.resume(), 400);
    socket.on("data", (chunk: Uint8Array) => {
      for (let i = 0; i < chunk.byteLength; i += 4096) {
        if (chunk[i] !== ((bytes + i) % (64 * 1024)) % 251) {
          ordered = false;
        }
      }
      bytes += chunk.byteLength;
    });
    socket.on("close", () => resolve({ bytes, ordered }));
    socket.on("error", () => resolve({ bytes, ordered }));
  });
}

describe("idleCuttingProxy", () => {
  it("passes every byte in order to a reader that holds off", async () => {
    const proxy = idleCuttingProxy("127.0.0.1", source(), { idleMs: 10_000 });
    stops.push(proxy.stop);
    expect(await readSlowly(proxy.port)).toEqual({
      bytes: TOTAL,
      ordered: true,
    });
    expect(proxy.cuts).toBe(0);
  }, 30_000);

  it("the control: the helper that ignored short writes loses bytes", async () => {
    const proxy = helperProxy("127.0.0.1", source(), { idleMs: 10_000 });
    stops.push(proxy.stop);
    const { bytes } = await readSlowly(proxy.port);
    expect(bytes).toBeLessThan(TOTAL);
  }, 30_000);

  it("cuts a connection idle for idleMs", async () => {
    const quiet = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: { data() {} },
    });
    stops.push(() => quiet.stop(true));
    const proxy = idleCuttingProxy("127.0.0.1", quiet.port, { idleMs: 200 });
    stops.push(proxy.stop);
    const started = Date.now();
    await new Promise<void>((resolve) => {
      const socket = connect({ host: "127.0.0.1", port: proxy.port });
      socket.on("close", () => resolve());
      socket.on("error", () => resolve());
    });
    expect(Date.now() - started).toBeGreaterThanOrEqual(150);
    expect(proxy.cuts).toBe(1);
  });
});
