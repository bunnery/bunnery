/**
 * The reply's format: its key derivation against an independent one, the
 * sealing half against the opening half, and every way to damage a reply.
 */
import type { OpenedMessage } from "../lib/server/decryptor";
import { Buffer } from "node:buffer";
import { createDecipheriv, hkdfSync } from "node:crypto";
import { describe, expect, it } from "bun:test";
import { concat, u32, utf8 } from "../lib/bytes";
import { createEncryptor, DecryptionError } from "../lib";
import type { SealedMessage, SealingEncryptor } from "../lib/encryptor";
import {
  joinContent,
  RECORD_BYTES,
  REPLY_LABEL,
  REPLY_NONCE_BYTES,
  SUITE,
} from "../lib/format";
import { suiteId } from "../lib/hpke";
import { openReply } from "../lib/reply";
import { createDecryptor } from "../lib/server";
import { internalsOf } from "../lib/server/decryptor";
import { exportSecret } from "../lib/server/hpke";
import { replySealer } from "../lib/server/reply";
import { pair, toHex, withoutMlKem } from "./helpers";

const keys = pair();
const encryptor = createEncryptor({
  publicKeys: keys.publicKey,
}) as SealingEncryptor;
const { open } = internalsOf(
  createDecryptor({ keys: keys.privateKey }),
  "test",
);

/** One exchange, as each side holds it. */
async function exchange(): Promise<{
  client: SealedMessage;
  server: OpenedMessage;
}> {
  const client = await encryptor["~seal"](utf8("anything"));
  return { client, server: await open(client.message) };
}

const HEAD = { s: 200, t: "text/plain" };

/** A reply of `parts`, each in its own record, the first behind the head. */
function replyOf(server: OpenedMessage, ...parts: string[]): Uint8Array[] {
  const { prefix, seal } = replySealer(server);
  return [
    prefix,
    ...parts.map((part, index) =>
      seal(
        index === 0 ? joinContent(HEAD, utf8(part)) : utf8(part),
        index === parts.length - 1,
      ),
    ),
  ];
}

/** A stream of `bytes`, in chunks of `size`. */
function streamOf(bytes: Uint8Array, size = bytes.length): ReadableStream {
  return new ReadableStream({
    start(controller) {
      for (let at = 0; at < bytes.length; at += size)
        controller.enqueue(bytes.slice(at, at + size));
      controller.close();
    },
  });
}

/** The text `bytes` opens to with `client`'s exchange, or the code it fails with. */
async function read(
  client: SealedMessage,
  bytes: Uint8Array,
  size?: number,
): Promise<string> {
  try {
    const { head, body } = await openReply(streamOf(bytes, size), client);
    expect(head).toEqual(HEAD);
    return await new Response(body).text();
  } catch (error) {
    if (error instanceof DecryptionError) return error.code;
    throw error;
  }
}

describe("the reply's key", () => {
  it("is Oblivious HTTP's derivation over HPKE's export, computed apart", async () => {
    for (const suite of [SUITE.hybrid, SUITE.classic]) {
      const { server } =
        suite === SUITE.hybrid
          ? await exchange()
          : await withoutMlKem(exchange);
      expect(server.suite).toBe(suite);
      const nonce = new Uint8Array(REPLY_NONCE_BYTES).fill(7);
      const { prefix, seal } = replySealer(server, nonce);
      const record = seal(utf8("hello"), true);
      expect(toHex(prefix)).toBe(`42580180${"07".repeat(32)}`);

      // RFC 9458, 4.4, with Node's own HKDF instead of this package's.
      const secret = exportSecret(server, suiteId(suite), utf8(REPLY_LABEL));
      const salt = concat(server.enc, nonce);
      const key = Buffer.from(hkdfSync("sha256", secret, salt, "key", 32));
      const iv = Buffer.from(hkdfSync("sha256", secret, salt, "nonce", 12));
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAAD(new Uint8Array([1]));
      decipher.setAuthTag(record.subarray(-16));
      const opened = Buffer.concat([
        decipher.update(record.subarray(4, -16)),
        decipher.final(),
      ]);
      expect(opened.toString()).toBe("hello");
    }
  });

  it("is another one for each reply, even to the same request", async () => {
    const { client, server } = await exchange();
    const [first, second] = [replyOf(server, "same"), replyOf(server, "same")];
    expect(toHex(first[1])).not.toBe(toHex(second[1]));
    expect(await read(client, concat(...first))).toBe("same");
    expect(await read(client, concat(...second))).toBe("same");
  });
});

describe("opening a reply", () => {
  it("opens one record or several, however the bytes arrive", async () => {
    const { client, server } = await exchange();
    for (const parts of [
      ["whole"],
      ["", ""],
      ["a", "b", ""],
      ["a", "b", "c"],
    ]) {
      const bytes = concat(...replyOf(server, ...parts));
      for (const size of [1, 7, 33, bytes.length])
        expect(await read(client, bytes, size)).toBe(parts.join(""));
    }
  });

  it("opens full records", async () => {
    const { client, server } = await exchange();
    const part = "x".repeat(RECORD_BYTES);
    const bytes = concat(...replyOf(server, "", part, part));
    expect(await read(client, bytes, 50_000)).toBe(part + part);
  });

  it("hands on the network's own error", async () => {
    const { client, server } = await exchange();
    const [prefix] = replyOf(server, "x");
    const failing = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(prefix.slice(0, 10));
        controller.error(new TypeError("network"));
      },
    });
    const failure = await openReply(failing, client).catch(
      (error: unknown) => error,
    );
    expect(failure).toEqual(new TypeError("network"));
  });
});

describe("a damaged reply", () => {
  it("fails with any byte changed, and opens untouched (control)", async () => {
    const { client, server } = await exchange();
    const bytes = concat(...replyOf(server, "one", "two"));
    expect(await read(client, bytes)).toBe("onetwo");
    for (let at = 0; at < bytes.length; at++) {
      const damaged = bytes.slice();
      damaged[at] ^= 1;
      expect([at, await read(client, damaged)]).toEqual([
        at,
        "DECRYPTION_FAILED",
      ]);
    }
  });

  it("fails cut anywhere, at a record's end included", async () => {
    const { client, server } = await exchange();
    const bytes = concat(...replyOf(server, "one", "two", ""));
    for (let length = 0; length < bytes.length; length++)
      expect([length, await read(client, bytes.slice(0, length))]).toEqual([
        length,
        "DECRYPTION_FAILED",
      ]);
  });

  it("fails with a record dropped, repeated, swapped or added", async () => {
    const { client, server } = await exchange();
    const [prefix, a, b, c] = replyOf(server, "a", "b", "c");
    for (const records of [
      [b, c],
      [a, c],
      [a, a, b, c],
      [a, b, b, c],
      [b, a, c],
      [a, b, c, c],
      [a, b, c, new Uint8Array([0])],
      [c],
    ])
      expect(await read(client, concat(prefix, ...records))).toBe(
        "DECRYPTION_FAILED",
      );
    expect(await read(client, concat(prefix, a, b, c))).toBe("abc");
  });

  it("does not open with another request's exchange", async () => {
    const { server } = await exchange();
    const { client: other } = await exchange();
    expect(await read(other, concat(...replyOf(server, "x")))).toBe(
      "DECRYPTION_FAILED",
    );
  });

  it("refuses a record of an impossible length before waiting for it", async () => {
    const { client, server } = await exchange();
    const { prefix } = replySealer(server);
    for (const length of [0, 15, RECORD_BYTES + 17, 0xffffffff]) {
      const endless = new ReadableStream<Uint8Array>({
        start: (controller) => controller.enqueue(concat(prefix, u32(length))),
      });
      const failure = await openReply(endless, client).catch(
        (error: unknown) => error,
      );
      expect(failure).toMatchObject({ code: "DECRYPTION_FAILED" });
    }
  });

  it("refuses an empty record that is not the last", async () => {
    const { client, server } = await exchange();
    const { prefix, seal } = replySealer(server);
    const bytes = concat(
      prefix,
      seal(joinContent(HEAD, utf8("a")), false),
      seal(new Uint8Array(0), false),
      seal(utf8("b"), true),
    );
    expect(await read(client, bytes)).toBe("DECRYPTION_FAILED");
  });

  it("refuses a first record without a whole head of the right shape", async () => {
    const { client, server } = await exchange();
    for (const content of [
      new Uint8Array([0, 50, 123]),
      new Uint8Array(0),
      joinContent({ s: "200" } as never, utf8("x")),
      joinContent({ s: 200, t: 1 } as never, utf8("x")),
      joinContent({ s: 200, d: 1 } as never, utf8("x")),
      joinContent({ purpose: "card", type: "json" }, utf8("1")),
    ]) {
      const { prefix, seal } = replySealer(server);
      expect(await read(client, concat(prefix, seal(content, true)))).toBe(
        "MALFORMED",
      );
    }
  });
});
