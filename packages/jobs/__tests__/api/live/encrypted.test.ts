import type { JobsLiveEncryptor as LiveEncryptor } from "../../../lib/api/contract";
import type { LiveClientOptions } from "../../../lib/api/contract/live/client";
import { beforeEach, describe, expect, it } from "bun:test";
import {
  JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
  JOBS_API_WS_SUBPROTOCOL,
} from "../../../lib/api/contract";
import { LiveClient } from "../../../lib/api/contract/live/client";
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
 * the real one encrypts is @bunnery/encryption's to test, and the client
 * against a real encrypted server is `connect.test.ts`'s.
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

/** What the opener was given for one connection. */
interface Opened {
  url: string;
  protocols: readonly string[];
  options?: { address?: string; socket?: unknown };
}

/**
 * An encryptor whose channel half loads (after `failures` failed loads) and
 * opens `FakeSocket`s; with `old`, one from before the opener took options
 * (no `"~options"` marker).
 */
function fakeEncryptor(failures = 0, old = false) {
  let left = failures;
  const loads: number[] = [];
  const opened: Opened[] = [];
  const open = (
    url: string,
    protocols: readonly string[],
    options?: Opened["options"],
  ) => {
    opened.push({ url, protocols, ...(options ? { options } : {}) });
    return new FakeSocket(url, [...protocols]) as never;
  };
  const encryptor: LiveEncryptor = {
    "~channel": () => {
      loads.push(loads.length);
      if (left > 0) {
        left -= 1;
        return Promise.reject(new Error("the chunk did not load"));
      }
      return Promise.resolve(
        old ? open : Object.assign(open, { "~options": true as const }),
      );
    },
  };
  return { encryptor, loads, opened };
}

/** A client over the encryptor. */
function makeClient(
  encryptor: LiveEncryptor,
  options: Partial<LiveClientOptions> = {},
) {
  return new LiveClient({
    url: "ws://localhost/jobs-api/ws",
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
    expect(plain, "plain sockets").toHaveLength(0);
  });

  it("negative control: without an encryptor, the same client makes a plain socket with bun-jobs.v1", async () => {
    const client = new LiveClient({
      url: "ws://localhost/jobs-api/ws",
      createSocket: (url, protocols) => new PlainSocket(url, protocols),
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
    expect(plain, "plain sockets").toHaveLength(0);
  });

  it("makes no socket when stopped while the encryption loads", async () => {
    const { encryptor, opened } = fakeEncryptor();
    const client = makeClient(encryptor);
    client.start();
    client.stop();
    await settle();
    expect(opened, "encrypted sockets").toHaveLength(0);
    expect(client.getSnapshot().state).toBe("closed");
  });

  it("retries a load that failed, loading again, and goes live", async () => {
    const { encryptor, loads, opened } = fakeEncryptor(1);
    const client = makeClient(encryptor);
    client.start();
    await settle();
    // As a connection that never opened: retried.
    expect(client.getSnapshot()).toMatchObject({
      state: "connecting",
      reason: "encryption-unavailable",
      detail: "The live-events socket could not connect; retrying",
      lastClose: { code: 1006, reason: "ENCRYPTION_UNAVAILABLE" },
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

  it("gives up at the first refused hello, naming the reason and the public key", async () => {
    const { encryptor, opened } = fakeEncryptor();
    const client = makeClient(encryptor);
    client.start();
    await settle();
    FakeSocket.last.readyState = 3;
    FakeSocket.last.onclose?.({ code: 1008, reason: "UNKNOWN_KEY" });
    await settle();
    timers.advance(60_000);
    await settle();
    expect(client.getSnapshot()).toEqual({
      state: "refused",
      reason: "encryption-refused",
      detail:
        "The server refused the encrypted live-events socket (UNKNOWN_KEY). Check that the page has the server's public key, that you are signed in and hold the events.connect permission",
      lastEventAt: null,
      lastClose: { code: 1008, reason: "UNKNOWN_KEY" },
    });
    expect(opened, "asked again").toHaveLength(1);
    expect(plain, "plain sockets").toHaveLength(0);
  });

  it("tells a 1008 after the answer, the rate limit, from a refused hello", async () => {
    const { encryptor } = fakeEncryptor();
    const client = makeClient(encryptor);
    client.start();
    await settle();
    FakeSocket.last.open();
    FakeSocket.last.receive(hello());
    await settle();
    FakeSocket.last.drop(1008);
    expect(client.getSnapshot()).toMatchObject({
      state: "reconnecting",
      reason: "policy",
    });
    client.stop();
  });

  it("reconnects after a 4700 with new keys, as encryption-broken", async () => {
    const { encryptor, opened } = fakeEncryptor();
    const client = makeClient(encryptor);
    client.start();
    await settle();
    FakeSocket.last.open();
    FakeSocket.last.receive(hello());
    await settle();
    FakeSocket.last.readyState = 3;
    FakeSocket.last.onclose?.({ code: 4700, reason: "ENCRYPTION_FAILED" });
    expect(client.getSnapshot()).toMatchObject({
      state: "reconnecting",
      reason: "encryption-broken",
      lastClose: { code: 4700, reason: "ENCRYPTION_FAILED" },
    });
    timers.advance(250);
    await settle();
    expect(opened).toHaveLength(2);
    client.stop();
  });

  it("reconnects after a 1011, as encryption-unavailable, and gives up as that if it never opened", async () => {
    const { encryptor } = fakeEncryptor();
    const client = makeClient(encryptor);
    client.start();
    for (const delay of [0, 250, 500]) {
      timers.advance(delay);
      await settle();
      FakeSocket.last.readyState = 3;
      FakeSocket.last.onclose?.({
        code: 1011,
        reason: "ENCRYPTION_UNAVAILABLE",
      });
      await settle();
    }
    expect(client.getSnapshot()).toMatchObject({
      state: "refused",
      reason: "encryption-unavailable",
    });
  });

  it("passes sealedPath and createSocket to the opener, never making a plain socket itself", async () => {
    const { encryptor, opened } = fakeEncryptor();
    const createSocket = (url: string, protocols: string[]) =>
      new PlainSocket(url, protocols);
    const client = makeClient(encryptor, {
      sealedPath: "/public/jobs-api/ws?tenant=a",
      createSocket,
    });
    client.start();
    await settle();
    expect(opened).toEqual([
      {
        url: "ws://localhost/jobs-api/ws",
        protocols: [JOBS_API_WS_ENCRYPTED_SUBPROTOCOL],
        options: {
          address: "/public/jobs-api/ws?tenant=a",
          socket: createSocket,
        },
      },
    ]);
    expect(plain, "plain sockets made by the client").toHaveLength(0);
    client.stop();
  });

  it("refuses with an encryptor too old for sealedPath, instead of sealing the wrong address", async () => {
    const { encryptor, opened } = fakeEncryptor(0, true);
    const client = makeClient(encryptor, { sealedPath: "/public/ws" });
    client.start();
    await settle();
    expect(opened, "connections").toHaveLength(0);
    expect(client.getSnapshot()).toMatchObject({
      state: "refused",
      reason: "encryption-unavailable",
      detail:
        "The encryptor is too old for sealedPath or createSocket: update @bunnery/encryption",
    });
  });

  it("negative control: the same old encryptor without the options connects", async () => {
    const { encryptor, opened } = fakeEncryptor(0, true);
    const client = makeClient(encryptor);
    client.start();
    await settle();
    expect(opened).toEqual([
      {
        url: "ws://localhost/jobs-api/ws",
        protocols: [JOBS_API_WS_ENCRYPTED_SUBPROTOCOL],
      },
    ]);
    client.stop();
  });

  it("with reconnect false, ends at the first close as closed, with the close's reason", async () => {
    const { encryptor, opened } = fakeEncryptor();
    const client = makeClient(encryptor, { reconnect: false });
    client.start();
    await settle();
    FakeSocket.last.open();
    FakeSocket.last.receive(hello());
    await settle();
    FakeSocket.last.drop(1001);
    timers.advance(60_000);
    await settle();
    expect(client.getSnapshot()).toMatchObject({
      state: "closed",
      reason: "going-away",
      detail: "The server is restarting",
    });
    expect(opened).toHaveLength(1);
  });
});
