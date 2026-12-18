import type { LiveClientOptions } from "../../../../app/jobs/live/client";
import type { LiveEncryptor } from "../../../../app/jobs/live/encrypted";
import {
  JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
  JOBS_API_WS_SUBPROTOCOL,
} from "@bunnery/jobs/api/contract";
import { beforeEach, describe, expect, it } from "bun:test";
import { LiveClient } from "../../../../app/jobs/live/client";
import { expectNone } from "../../../harness/assert";
import { FakeSocket, FakeTimers, hello } from "./fakes";

/** Lets the encryption's load and every promise after it settle. */
const settle = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/**
 * `LiveClient` with an `encryptor`: its sockets are the encryptor's, offering
 * only `bun-jobs.v1.encrypted`, and a plain `WebSocket` is never made. The
 * encryptor here is a fake whose sockets are the test's `FakeSocket`s: what
 * the real one encrypts is @bunnery/encryption's to test, and the console
 * against a real encrypted server is `encryptedMount.e2e.test.ts`'s.
 */

let timers: FakeTimers;
/** Plain sockets made: there must be none with an encryptor. */
let plain: string[][];

/** A plain `WebSocket` that records being made. */
class PlainSocket extends FakeSocket {
  constructor(url: string, protocols: string[]) {
    super(url, protocols);
    plain.push(protocols);
  }
}

beforeEach(() => {
  FakeSocket.instances = [];
  plain = [];
  timers = new FakeTimers();
});

/** An encryptor whose channel half loads (after `failures` failed loads) and opens `FakeSocket`s. */
function fakeEncryptor(failures = 0) {
  let left = failures;
  const loads: number[] = [];
  const opened: { url: string; protocols: readonly string[] }[] = [];
  const encryptor: LiveEncryptor = {
    "~channel": () => {
      loads.push(loads.length);
      if (left > 0) {
        left -= 1;
        return Promise.reject(new Error("the chunk did not load"));
      }
      return Promise.resolve((url: string, protocols: readonly string[]) => {
        opened.push({ url, protocols });
        return new FakeSocket(url, [...protocols]) as never;
      });
    },
  };
  return { encryptor, loads, opened };
}

/** A client over the encryptor, with the plain socket as its `WebSocket`. */
function makeClient(
  encryptor: LiveEncryptor,
  options: Partial<LiveClientOptions> = {},
) {
  return new LiveClient({
    url: "ws://localhost/jobs-api/ws",
    WebSocket: PlainSocket,
    encryptor,
    timers,
    random: () => 0,
    ...options,
  });
}

describe("LiveClient with an encryptor", () => {
  it("connects through the encryptor's socket with bun-jobs.v1.encrypted only, never a plain WebSocket", async () => {
    const { encryptor, opened } = fakeEncryptor();
    const client = makeClient(encryptor);
    client.start();
    expect(client.getSnapshot().state).toBe("connecting");
    await settle();
    expect(opened).toEqual([
      {
        url: "ws://localhost/jobs-api/ws",
        protocols: [JOBS_API_WS_ENCRYPTED_SUBPROTOCOL],
      },
    ]);
    const socket = FakeSocket.last;
    socket.open();
    socket.receive(hello());
    await settle();
    expect(client.getSnapshot().state).toBe("live");
    expect(client.sessionId).toBe("s1");
    const hold = client.hold({ channels: ["queue/mail"] });
    await settle();
    expect(socket.ops("subscribe")).toHaveLength(1);
    hold.release();
    client.stop();
    expect(socket.closedWith).toBe(1000);
    expectNone(plain, "plain sockets");
  });

  it("negative control: without an encryptor, the same client makes a plain socket with bun-jobs.v1", async () => {
    const client = new LiveClient({
      url: "ws://localhost/jobs-api/ws",
      WebSocket: PlainSocket,
      timers,
      random: () => 0,
    });
    client.start();
    expect(plain).toEqual([[JOBS_API_WS_SUBPROTOCOL]]);
    client.stop();
  });

  it("loads the encryptor's channel half once, and reconnects through it", async () => {
    const { encryptor, loads, opened } = fakeEncryptor();
    const client = makeClient(encryptor);
    client.start();
    await settle();
    FakeSocket.last.open();
    FakeSocket.last.receive(hello());
    await settle();
    FakeSocket.last.drop(1001);
    timers.advance(250);
    await settle();
    expect(opened).toHaveLength(2);
    expect(loads).toHaveLength(1);
    expect(opened[1].protocols).toEqual([JOBS_API_WS_ENCRYPTED_SUBPROTOCOL]);
    client.stop();
    expectNone(plain, "plain sockets");
  });

  it("makes no socket when stopped while the encryption loads", async () => {
    const { encryptor, opened } = fakeEncryptor();
    const client = makeClient(encryptor);
    client.start();
    client.stop();
    await settle();
    expectNone(opened, "encrypted sockets");
    expect(client.getSnapshot().state).toBe("off");
  });

  it("retries a load that failed, loading again, and goes live", async () => {
    const { encryptor, loads, opened } = fakeEncryptor(1);
    const client = makeClient(encryptor);
    client.start();
    await settle();
    // As a connection that never opened: retried.
    expect(client.getSnapshot()).toMatchObject({
      state: "connecting",
      detail: "The live-events socket could not connect; retrying",
    });
    timers.advance(250);
    await settle();
    expect(loads).toHaveLength(2);
    expect(opened).toHaveLength(1);
    FakeSocket.last.open();
    FakeSocket.last.receive(hello());
    await settle();
    expect(client.getSnapshot().state).toBe("live");
    client.stop();
  });

  it("gives up after refused hellos, naming the reason and the public key", async () => {
    const { encryptor } = fakeEncryptor();
    const client = makeClient(encryptor);
    client.start();
    for (const delay of [0, 250, 500]) {
      timers.advance(delay);
      await settle();
      FakeSocket.last.readyState = 3;
      FakeSocket.last.onclose?.({ code: 1008, reason: "UNKNOWN_KEY" });
      await settle();
    }
    expect(client.getSnapshot()).toEqual({
      state: "refused",
      detail:
        "The server refused the encrypted live-events socket (UNKNOWN_KEY). Check that the page has the server's public key, that you are signed in and hold the events.connect permission",
      lastEventAt: null,
    });
    expectNone(plain, "plain sockets");
  });
});
