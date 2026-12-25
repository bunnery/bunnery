/**
 * `onExchange`, the debugging hook of `encryptedFetch()`, `encryptRoutes()`
 * and `channel()`: it is given each exchange in plain text, as the page holds
 * it, and changes nothing that is sent. What it throws is logged, and the
 * exchange goes on. Each check that it sees plain text also runs on what went
 * on the wire, where it must fail: otherwise it would prove nothing.
 */
import type { EncryptedExchange } from "../lib";
import type { Routes } from "./clientHelpers";
import { Buffer } from "node:buffer";
import { BunHttpAdapter } from "@bunnery/common";
import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { createEncryptor, encryptedFetch } from "../lib";
import { encryptRoutes } from "../lib/client";
import { MEDIA_TYPE } from "../lib/format";
import { encryptedRoute } from "../lib/http";
import { createDecryptor } from "../lib/server";
import { api, keys, proxyTo, secret, serve, until } from "./channelHelpers";
import { makeShop, REPLY, SECRET } from "./clientHelpers";
import { pair } from "./helpers";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const end of cleanup.splice(0).reverse()) await end();
});

/** A request or a reply as text, whatever its body. */
async function textOf(message: Request | Response): Promise<string> {
  return Buffer.from(await message.clone().arrayBuffer()).toString("latin1");
}

/** What is wrong with `exchange` as the plain one of a payment; empty when nothing is. */
async function notPlain(exchange: {
  request: Request;
  reply: Response;
}): Promise<string[]> {
  const found: string[] = [];
  if (!(await textOf(exchange.request)).includes(SECRET))
    found.push("the request does not show the secret");
  if (!(await textOf(exchange.reply)).includes(REPLY))
    found.push("the reply does not show the server's answer");
  if (exchange.reply.headers.get("content-type") === MEDIA_TYPE)
    found.push("the reply is the encrypted one");
  return found;
}

/** A server that answers what it is sent, and the wire between it and `encryptedFetch()`. */
function echoServer() {
  const { privateKey, publicKey } = pair();
  const decryptor = createDecryptor({ keys: privateKey });
  const adapter = new BunHttpAdapter();
  adapter.use(encryptedRoute(decryptor));
  adapter.post("/pay", (req, res) => {
    res.json({ card: (req.body as { card: string }).card, reply: REPLY });
  });
  adapter.get("/me", (_req, res) => {
    res.json({ reply: REPLY });
  });
  adapter.get("/fail", (_req, res) => {
    res.status(500).json({ reply: REPLY });
  });
  /** What went between the two, as anyone on the way sees it. */
  const wire: { request: Request; reply: Response }[] = [];
  const send = async (request: Request): Promise<Response> => {
    // Bun types `clone()` with the Request and Response of undici-types.
    const reply = await adapter.fetch(request.clone() as Request);
    wire.push({ request, reply: reply.clone() as Response });
    return reply;
  };
  const encryptor = createEncryptor({ publicKeys: publicKey });
  return { encryptor, send, wire };
}

const PAYMENT = {
  method: "POST",
  headers: { "content-type": "application/json", "x-trace": "t-1" },
  body: JSON.stringify({ card: SECRET }),
};

describe("encryptedFetch()'s onExchange", () => {
  it("is given the plain request and the opened reply", async () => {
    const { encryptor, send, wire } = echoServer();
    const told: EncryptedExchange[] = [];
    const secureFetch = encryptedFetch(encryptor, {
      fetch: send,
      onExchange: (exchange) => void told.push(exchange),
    });
    const response = await secureFetch("http://shop.test/pay?x=1", PAYMENT);
    expect(await response.json()).toEqual({ card: SECRET, reply: REPLY });
    expect(told).toHaveLength(1);
    const [{ request, reply }] = told;
    expect(await notPlain(told[0])).toEqual([]);
    expect(request.method).toBe("POST");
    expect(request.url).toBe("http://shop.test/pay?x=1");
    expect(request.headers.get("content-type")).toBe("application/json");
    expect(request.headers.get("x-trace")).toBe("t-1");
    expect(reply.status).toBe(200);
    expect(reply.encrypted).toBe(true);
    expect(await reply.json()).toEqual({ card: SECRET, reply: REPLY });
    // Negative control: what went on the wire fails the same check.
    expect(await notPlain(wire[0])).toEqual([
      "the request does not show the secret",
      "the reply does not show the server's answer",
      "the reply is the encrypted one",
    ]);
  });

  it("is given a request without a body, and a plain error with encrypted: false", async () => {
    const { encryptor, send } = echoServer();
    const told: EncryptedExchange[] = [];
    const secureFetch = encryptedFetch(encryptor, {
      fetch: async (request) =>
        new URL(request.url).pathname === "/down"
          ? new Response("Bad Gateway", { status: 502 })
          : send(request),
      onExchange: (exchange) => void told.push(exchange),
    });
    await secureFetch("http://shop.test/me");
    await secureFetch("http://shop.test/down");
    expect(told.map(({ request }) => request.method)).toEqual(["GET", "GET"]);
    expect(await told[0].request.text()).toBe("");
    expect(await told[0].reply.json()).toEqual({ reply: REPLY });
    expect(told[1].reply.status).toBe(502);
    expect(told[1].reply.encrypted).toBe(false);
    expect(await told[1].reply.text()).toBe("Bad Gateway");
  });

  it("leaves the caller's reply whole, the hook having read its own", async () => {
    const { encryptor, send } = echoServer();
    const secureFetch = encryptedFetch(encryptor, {
      fetch: send,
      onExchange: ({ request, reply }) => {
        void request.text();
        void reply.text();
      },
    });
    const response = await secureFetch("http://shop.test/fail");
    expect(response.status).toBe(500);
    expect(response.encrypted).toBe(true);
    expect(await response.json()).toEqual({ reply: REPLY });
  });

  it("changes nothing on the wire", async () => {
    /** One call's wire, without what is random in it. */
    const run = async (
      onExchange?: (exchange: EncryptedExchange) => void,
    ): Promise<object> => {
      const { encryptor, send, wire } = echoServer();
      const secureFetch = encryptedFetch(encryptor, {
        fetch: send,
        ...(onExchange === undefined ? {} : { onExchange }),
      });
      const response = await secureFetch("http://shop.test/pay", PAYMENT);
      const [{ request, reply }] = wire;
      return {
        line: `${request.method} ${request.url}`,
        headers: [...request.headers],
        sent: (await request.arrayBuffer()).byteLength,
        status: reply.status,
        replyHeaders: [...reply.headers].filter(([name]) => name !== "date"),
        received: (await reply.arrayBuffer()).byteLength,
        read: await response.text(),
      };
    };
    const without = await run();
    const withHook = await run(() => {});
    expect(withHook).toEqual(without);
    // Control: the comparison sees a change of a single header.
    const { encryptor, send, wire } = echoServer();
    await encryptedFetch(encryptor, { fetch: send })("http://shop.test/pay", {
      ...PAYMENT,
      headers: { ...PAYMENT.headers, "x-trace": "t-2" },
    });
    expect([...wire[0].request.headers]).not.toEqual(
      (without as { headers: unknown }).headers,
    );
  });

  it("is not called when it is not given, nor when the exchange throws", async () => {
    const { encryptor } = echoServer();
    const told: unknown[] = [];
    const secureFetch = encryptedFetch(encryptor, {
      fetch: async () => Response.json({ plain: true }),
      onExchange: (exchange) => void told.push(exchange),
    });
    await expect(secureFetch("http://shop.test/me")).rejects.toMatchObject({
      name: "PlaintextReplyError",
    });
    expect(told).toEqual([]);
  });

  it("logs what it throws, or rejects with, and the exchange goes on", async () => {
    const { encryptor, send } = echoServer();
    const errors = spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const onExchange of [
        () => {
          throw new Error("hook broke");
        },
        async () => {
          throw new Error("hook broke later");
        },
      ]) {
        const secureFetch = encryptedFetch(encryptor, {
          fetch: send,
          onExchange,
        });
        const response = await secureFetch("http://shop.test/pay", PAYMENT);
        expect(await response.json()).toEqual({ card: SECRET, reply: REPLY });
      }
      await until(() => errors.mock.calls.length === 2);
      expect(errors.mock.calls.map(([text]) => text)).toEqual([
        "onExchange threw; the exchange went on",
        "onExchange threw; the exchange went on",
      ]);
      expect(
        errors.mock.calls.map(([, error]) => (error as Error).message),
      ).toEqual(["hook broke", "hook broke later"]);
    } finally {
      errors.mockRestore();
    }
  });
});

describe("encryptRoutes()' onExchange", () => {
  /** A shop and a client whose `/payments` and `/me` are encrypted. */
  function shopClient(onExchange?: (exchange: EncryptedExchange) => void) {
    const shop = makeShop();
    const wire: { request: Request; reply: Response }[] = [];
    const client = createClient<Routes>({
      baseUrl: "http://shop.test/v1",
      retry: false,
      middleware: [
        encryptRoutes(createEncryptor({ publicKeys: shop.publicKey }), {
          routes: ["POST /payments/:id", "GET /me"],
          ...(onExchange === undefined ? {} : { onExchange }),
        }),
      ],
      fetch: async (request) => {
        const reply = await shop.adapter.fetch(request.clone() as Request);
        wire.push({ request, reply: reply.clone() as Response });
        return reply;
      },
    });
    return { client, wire };
  }
  const pay = { params: { id: "7" }, body: { card: SECRET } };

  it("is given the plain request and reply of each route it encrypts, and no other", async () => {
    const told: EncryptedExchange[] = [];
    const { client, wire } = shopClient((exchange) => void told.push(exchange));
    const paid = await client.post("/payments/:id", pay);
    expect(paid.data).toMatchObject({ card: SECRET, reply: REPLY });
    await client.post("/open", { body: { text: "not encrypted" } });
    expect(told).toHaveLength(1);
    expect(await notPlain(told[0])).toEqual([]);
    expect(told[0].request.url).toBe("http://shop.test/v1/payments/7");
    expect(told[0].reply.encrypted).toBe(true);
    // Negative control: the wire fails the same check.
    expect(await notPlain(wire[0])).toHaveLength(3);
  });

  it("changes nothing on the wire, and a throw does not stop the call", async () => {
    const errors = spyOn(console, "error").mockImplementation(() => {});
    try {
      const plain = shopClient();
      const hooked = shopClient(() => {
        throw new Error("hook broke");
      });
      for (const { client } of [plain, hooked])
        expect((await client.post("/payments/:id", pay)).data).toMatchObject({
          card: SECRET,
        });
      const shape = async ({ request, reply }: (typeof plain.wire)[0]) => ({
        line: `${request.method} ${request.url}`,
        // The client gives every attempt a new request id, so compare that
        // header by its form, and every other header by its value.
        headers: [...request.headers].map(([name, value]) =>
          name === "x-request-id"
            ? [name, /^[0-9a-f-]{36}$/.test(value)]
            : [name, value],
        ),
        sent: (await request.arrayBuffer()).byteLength,
        status: reply.status,
        received: (await reply.arrayBuffer()).byteLength,
      });
      expect(await shape(hooked.wire[0])).toEqual(await shape(plain.wire[0]));
      expect(errors).toHaveBeenCalledTimes(1);
    } finally {
      errors.mockRestore();
    }
  });
});

describe("channel()'s onExchange, on an encrypted channel", () => {
  /** A served encrypted channel, a proxy that records, and a client through it. */
  async function setUp(onExchange?: (exchange: unknown) => void) {
    const served = await serve(secret);
    cleanup.push(served.stop);
    const proxy = proxyTo(served.port);
    cleanup.push(proxy.stop);
    const { client, logged } = api(proxy.port);
    const room = channel(client, secret, {
      params: { room: "lobby" },
      encryptor: createEncryptor({ publicKeys: keys.publicKey }),
      reconnect: false,
      ...(onExchange === undefined ? {} : { onExchange }),
    });
    cleanup.push(() => room.close());
    return { room, proxy, logged };
  }

  it("is given each message in plain text, both ways, which the wire does not show", async () => {
    const told: { direction: string; data: unknown }[] = [];
    const { room, proxy } = await setUp((exchange) => {
      told.push(exchange as (typeof told)[0]);
    });
    expect(await room.request("say", { text: SECRET })).toEqual({
      text: SECRET.toUpperCase(),
    });
    expect(told.map(({ direction }) => direction)).toEqual(["send", "receive"]);
    const [sent, received] = told.map(({ data }) =>
      JSON.parse(data as string),
    ) as { type: string; data: { text: string } }[];
    expect(sent).toMatchObject({ type: "say", data: { text: SECRET } });
    expect(received).toMatchObject({
      type: "said",
      data: { text: SECRET.toUpperCase() },
    });
    // Negative control: the same messages on the wire show neither.
    const onWire = proxy.wire
      .map(({ data }) => Buffer.from(data as Uint8Array).toString("latin1"))
      .join("\n");
    expect(onWire).not.toContain(SECRET);
    expect(onWire).not.toContain(SECRET.toUpperCase());
  });

  it("changes nothing on the wire, and a throw is logged while the channel goes on", async () => {
    const plain = await setUp();
    const hooked = await setUp(() => {
      throw new Error("hook broke");
    });
    for (const { room } of [plain, hooked])
      expect(await room.request("say", { text: "same" })).toEqual({
        text: "SAME",
      });
    const shape = (wire: typeof plain.proxy.wire) =>
      wire.map(({ to, data }) => [to, typeof data, data.length]);
    expect(shape(hooked.proxy.wire)).toEqual(shape(plain.proxy.wire));
    await until(() => hooked.logged.length === 2);
    for (const line of hooked.logged) {
      expect(line).toStartWith("/rooms/:room: onExchange threw ");
      expect(line).toContain("hook broke");
    }
    expect(plain.logged).toEqual([]);
  });
});
