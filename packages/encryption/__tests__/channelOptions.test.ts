/**
 * The opener's third argument, which `connectJobsLive()` of @bunnery/jobs
 * passes: `address`, sealed instead of the URL's path and query, and
 * `socket`, which makes the `WebSocket` underneath every connection. Neither
 * changes the wire format: the published vectors (`channelVectors.test.ts`)
 * still pass as they are.
 */
import type { Served } from "./channelHelpers";
import type { ChannelSocket } from "../lib/types";
import { afterEach, describe, expect, it } from "bun:test";
import { createEncryptor } from "../lib";
import { createDecryptor } from "../lib/server";
import { secret, serve } from "./channelHelpers";
import { pair } from "./helpers";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const end of cleanup.splice(0).reverse()) await end();
});

const keys = pair("live");

/** A served encrypted channel. */
async function served(
  options: Parameters<typeof serve>[1] = {},
): Promise<Served> {
  const one = await serve(secret, {
    decryptor: createDecryptor({ keys: keys.privateKey }),
    ...options,
  });
  cleanup.push(one.stop);
  return one;
}

/** How one connection ended up: `"open"`, or its close. */
function outcome(socket: ChannelSocket): Promise<string> {
  return new Promise((resolve) => {
    socket.onopen = () => {
      resolve("open");
      socket.close();
    };
    socket.onclose = ({ code, reason }) => resolve(`${code} ${reason}`);
  });
}

describe("the opener", () => {
  it('is marked "~options", so a caller can tell it takes options', async () => {
    const open = await createEncryptor({ publicKeys: keys.publicKey })[
      "~channel"
    ]();
    expect(open["~options"]).toBe(true);
    expect(typeof open).toBe("function");
  });
});

describe("address", () => {
  it("is sealed instead of the URL's path, for a client on another route", async () => {
    // The server was told its public address, behind a prefix a proxy strips.
    const one = await served({ path: ({ path }) => `/v1${path}` });
    const open = await createEncryptor({ publicKeys: keys.publicKey })[
      "~channel"
    ]();
    const url = `ws://127.0.0.1:${one.port}/rooms/a?x=1`;
    expect(await outcome(open(url, [], { address: "/v1/rooms/a?x=1" }))).toBe(
      "open",
    );
    // Controls: the URL's own path, and the right path with another query.
    expect(await outcome(open(url, []))).toBe("1008 WRONG_ROUTE");
    expect(await outcome(open(url, [], { address: "/v1/rooms/a" }))).toBe(
      "1008 WRONG_ROUTE",
    );
  });

  it("is sealed as written, without normalising it", async () => {
    const one = await served({ path: ({ path }) => `/v1${path}` });
    const open = await createEncryptor({ publicKeys: keys.publicKey })[
      "~channel"
    ]();
    const url = `ws://127.0.0.1:${one.port}/rooms/a`;
    // `new URL()` would turn this into /v1/rooms/a: the server compares strings.
    expect(await outcome(open(url, [], { address: "/v1/x/../rooms/a" }))).toBe(
      "1008 WRONG_ROUTE",
    );
  });
});

describe("socket", () => {
  it("makes the WebSocket underneath, with what it adds reaching the server", async () => {
    const one = await served();
    const open = await createEncryptor({ publicKeys: keys.publicKey })[
      "~channel"
    ]();
    const made: [string, string[]][] = [];
    const socket = (url: string, protocols: string[]) => {
      made.push([url, protocols]);
      return new WebSocket(url, {
        protocols,
        headers: { "x-test-token": "demo-token-not-a-real-secret" },
      });
    };
    const url = `ws://127.0.0.1:${one.port}/rooms/a`;
    expect(await outcome(open(url, [], { socket }))).toBe("open");
    expect(made).toEqual([[url, []]]);

    // What the upgrade carries, as a server in front would read it.
    const seen: (string | null)[] = [];
    const front = Bun.serve({
      port: 0,
      fetch(request) {
        seen.push(request.headers.get("x-test-token"));
        return new Response(null, { status: 401 });
      },
    });
    cleanup.push(() => front.stop(true));
    const there = `ws://127.0.0.1:${front.port}/rooms/a`;
    await outcome(open(there, [], { socket }));
    expect(seen).toEqual(["demo-token-not-a-real-secret"]);
    // Control: without the option, no such header arrives.
    await outcome(open(there, []));
    expect(seen).toEqual(["demo-token-not-a-real-secret", null]);
  });

  it("is handed a copy of the subprotocols", async () => {
    const one = await served();
    const open = await createEncryptor({ publicKeys: keys.publicKey })[
      "~channel"
    ]();
    const protocols: readonly string[] = [];
    let given: string[] | undefined;
    const socket = (url: string, copy: string[]) => {
      given = copy;
      return new WebSocket(url, copy);
    };
    await outcome(
      open(`ws://127.0.0.1:${one.port}/rooms/a`, protocols, { socket }),
    );
    expect(given).toEqual([]);
    expect(given).not.toBe(protocols);
  });

  it("makes the second connection too, after the server dropped the key", async () => {
    const old = pair("old");
    const current = pair("current");
    const one = await served({
      decryptor: createDecryptor({ keys: current.privateKey }),
    });
    let loads = 0;
    const encryptor = createEncryptor({
      // The page holds an old key first; asked again, it has the current one.
      publicKeys: async () => (loads++ === 0 ? old : current).publicKey,
    });
    const open = await encryptor["~channel"]();
    let made = 0;
    const socket = (url: string, protocols: string[]) => {
      made++;
      return new WebSocket(url, protocols);
    };
    expect(
      await outcome(open(`ws://127.0.0.1:${one.port}/rooms/a`, [], { socket })),
    ).toBe("open");
    expect(loads).toBe(2);
    expect(made).toBe(2);
  });

  it("keeps the address on the second connection", async () => {
    const old = pair("old");
    const current = pair("current");
    const one = await served({
      decryptor: createDecryptor({ keys: current.privateKey }),
      path: ({ path }) => `/v1${path}`,
    });
    let loads = 0;
    const encryptor = createEncryptor({
      publicKeys: async () => (loads++ === 0 ? old : current).publicKey,
    });
    const open = await encryptor["~channel"]();
    expect(
      await outcome(
        open(`ws://127.0.0.1:${one.port}/rooms/a`, [], {
          address: "/v1/rooms/a",
        }),
      ),
    ).toBe("open");
    expect(loads).toBe(2);
  });
});
