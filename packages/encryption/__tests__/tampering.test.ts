/** Nothing but the message as it was sealed opens, and junk costs nothing. */
import { describe, expect, it, spyOn } from "bun:test";
import * as nodeCrypto from "node:crypto";
import { concat, u32 } from "../lib/bytes";
import {
  infoOf,
  joinMessage,
  messagePrefix,
  readMessage,
  RECORD_BYTES,
  splitRecords,
  SUITE,
  TAG_BYTES,
} from "../lib/format";
import {
  encapsulate,
  encapsulateClassic,
  schedule,
  sealRecords,
  suiteId,
} from "../lib/hpke";
import { createEncryptor } from "../lib/index";
import { parseKeys, PUBLIC_PREFIX } from "../lib/keys";
import { createDecryptor } from "../lib/server";
import { bytesOf, hex, outcome, pair, textOf, withoutMlKem } from "./helpers";

const keys = pair();
const encryptor = createEncryptor({ publicKeys: keys.publicKey });
const decryptor = createDecryptor({ keys: keys.privateKey });

/** A message of several records, and its parts. */
async function long() {
  const message = bytesOf(
    await encryptor.encrypt(new Uint8Array(3 * RECORD_BYTES), {
      purpose: "test",
    }),
  );
  return { message, ...readMessage(message) };
}

/** A short message in each suite. */
const short = {
  "with ML-KEM": () => encryptor.encrypt("x", { purpose: "test" }),
  "with X25519 alone": () =>
    withoutMlKem(() => encryptor.encrypt("x", { purpose: "test" })),
};

describe.each(Object.entries(short))("a changed message %s", (_name, seal) => {
  it("fails with any one byte changed", async () => {
    const message = bytesOf(await seal());
    expect(await outcome(decryptor, textOf(message))).toBe("opened");
    const seen = new Set<string>();
    for (let at = 0; at < message.length; at++) {
      for (const bit of [1, 0x80]) {
        const changed = message.slice();
        changed[at] ^= bit;
        seen.add(await outcome(decryptor, textOf(changed)));
      }
    }
    expect([...seen].sort()).toEqual([
      "DECRYPTION_FAILED",
      "MALFORMED",
      "UNKNOWN_KEY",
    ]);
  });

  it("fails cut short at any length, or with bytes added", async () => {
    const message = bytesOf(await seal());
    for (let end = 0; end < message.length; end++)
      expect(await outcome(decryptor, textOf(message.slice(0, end)))).toBe(
        "MALFORMED",
      );
    expect(
      await outcome(decryptor, textOf(concat(message, new Uint8Array(1)))),
    ).toBe("MALFORMED");
  });

  it("fails with the other suite's number", async () => {
    const message = bytesOf(await seal());
    message[3] = message[3] === SUITE.hybrid ? SUITE.classic : SUITE.hybrid;
    expect(await outcome(decryptor, textOf(message))).not.toBe("opened");
  });
});

describe("a changed long message", () => {
  it("fails with records removed, moved or repeated", async () => {
    const { prefix, enc, records } = await long();
    expect(records.length).toBe(4);
    const [a, b, c, d] = records as [
      Uint8Array,
      Uint8Array,
      Uint8Array,
      Uint8Array,
    ];
    const opens = (parts: Uint8Array[]): Promise<string> =>
      outcome(decryptor, textOf(joinMessage(prefix, enc, parts)));
    expect(await opens([a, b, c, d])).toBe("opened");
    for (const parts of [
      [a, b, c], // cut at a record's edge
      [a],
      [a, b, c, c], // a full record last
      [d],
      [b, c, d],
      [a, c, d],
      [b, a, c, d],
      [a, a, b, c, d],
    ])
      expect(await opens(parts)).toBe("DECRYPTION_FAILED");
    // A short record before the last is refused unopened.
    expect(await opens([a, b, d, c])).toBe("MALFORMED");
    expect(await opens([a, b, c, d, d])).toBe("MALFORMED");
  });

  it("fails with another message's records or one-time key", async () => {
    const [one, two] = [await long(), await long()];
    const opens = (enc: Uint8Array, records: readonly Uint8Array[]) =>
      outcome(decryptor, textOf(joinMessage(one.prefix, enc, records)));
    expect(await opens(two.enc, one.records)).toBe("DECRYPTION_FAILED");
    expect(
      await opens(one.enc, [...one.records.slice(0, 3), two.records[3]]),
    ).toBe("DECRYPTION_FAILED");
  });
});

describe("a hostile message", () => {
  it.each([
    ["nothing", ""],
    ["not base64url", "a+b/"],
    ["padding", "QlgB=="],
    ["an impossible length", "QlgBA"],
    ["a plain value", "4242424242424242"],
    ["spare bits set", "Qlh"],
  ])("%s is malformed", async (_name, text) => {
    expect(await outcome(decryptor, text)).toBe("MALFORMED");
  });

  it.each([undefined, null, 42, {}, ["x"]])(
    "%p is malformed, not a crash",
    async (value) => {
      expect(await outcome(decryptor, value as string)).toBe("MALFORMED");
    },
  );

  it("one message has one spelling", async () => {
    // One byte in the last group: its second character has four spare bits.
    let message: string;
    do {
      message = await encryptor.encrypt("x".repeat(Math.random() * 9), {
        purpose: "test",
      });
    } while (message.length % 4 !== 2);
    const alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const last = alphabet.indexOf(message.at(-1)!);
    const other = message.slice(0, -1) + alphabet[last + 1];
    expect(await outcome(decryptor, message)).toBe("opened");
    expect(await outcome(decryptor, other)).toBe("MALFORMED");
  });

  it("a length beyond the message, or a record too large or too small, is refused before any key is used", async () => {
    const agree = spyOn(nodeCrypto, "createPublicKey");
    const enc = new Uint8Array(32).fill(9);
    const head = concat(messagePrefix("test", SUITE.classic), enc);
    const tag = new Uint8Array(TAG_BYTES);
    const short = new Uint8Array(TAG_BYTES + 1);
    const bad = [
      head,
      concat(head, u32(0xffffffff), tag),
      concat(head, u32(TAG_BYTES + 1), tag),
      concat(head, u32(TAG_BYTES - 1), new Uint8Array(TAG_BYTES - 1)),
      concat(
        head,
        u32(RECORD_BYTES + TAG_BYTES + 1),
        new Uint8Array(RECORD_BYTES + TAG_BYTES + 1),
      ),
      // An empty record, and short ones before the last: work for nothing.
      concat(head, u32(TAG_BYTES), tag),
      concat(head, ...[1, 2].flatMap(() => [u32(TAG_BYTES + 1), short])),
    ];
    for (const message of bad)
      expect(await outcome(decryptor, textOf(message))).toBe("MALFORMED");
    expect(agree).not.toHaveBeenCalled();
    agree.mockRestore();
  });

  it.each([
    ["no id", []],
    ["a 33-character id", Array.from({ length: 33 }, () => 0x61)],
    ["an id with a line break", [0x61, 0x0a]],
    ["an id beyond ASCII", [0xc3, 0xa9]],
  ])("%s is malformed", async (_name, id) => {
    const message = concat(
      new Uint8Array([0x42, 0x58, 1, 1, id.length, ...id]),
      new Uint8Array(32),
      u32(TAG_BYTES + 1),
      new Uint8Array(TAG_BYTES + 1),
    );
    expect(await outcome(decryptor, textOf(message))).toBe("MALFORMED");
  });

  it("a low-order one-time key is refused on either side", async () => {
    for (const point of [
      "00".repeat(32),
      `01${"00".repeat(31)}`,
      "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
    ]) {
      const message = joinMessage(
        messagePrefix("test", SUITE.classic),
        hex(point),
        [new Uint8Array(TAG_BYTES + 1)],
      );
      expect(await outcome(decryptor, textOf(message))).toBe(
        "DECRYPTION_FAILED",
      );
      await expect(encapsulateClassic(hex(point))).rejects.toThrow(
        "not a usable X25519 key",
      );
    }
  });

  // Whoever holds the public key can seal any content, not only what encrypt() writes.
  it.each([
    ["no head", []],
    ["a head longer than the content", [0xff, 0xff, 0x7b]],
    ["a head that is not JSON", [0, 1, 0x7b]],
    ["a head that is null", [0, 4, 0x6e, 0x75, 0x6c, 0x6c]],
    ["no purpose", [0, 2, 0x7b, 0x7d]],
  ])("sealed content with %s is malformed", async (_name, content) => {
    expect(await outcome(decryptor, await sealRaw(content))).toBe("MALFORMED");
  });

  it.each([
    ["an unknown type", { purpose: "test", type: "xml" }, "1"],
    ["JSON that is not", { purpose: "test", type: "json" }, "{"],
  ])("sealed content with %s is malformed", async (_name, head, body) => {
    const text = new TextEncoder().encode(JSON.stringify(head));
    const content = [
      0,
      text.length,
      ...text,
      ...new TextEncoder().encode(body),
    ];
    expect(await outcome(decryptor, await sealRaw(content))).toBe("MALFORMED");
  });

  it("an error says nothing about the keys or the message", async () => {
    const message = bytesOf(await encryptor.encrypt("x", { purpose: "test" }));
    message[message.length - 1] ^= 1;
    const error = (await decryptor
      .decrypt(textOf(message), { purpose: "test" })
      .catch((e: unknown) => e)) as Error;
    expect(error.message).toBe("The message could not be decrypted");
    expect(error.cause).toBeUndefined();
  });
});

/** A message holding exactly `content`. */
async function sealRaw(content: readonly number[]): Promise<string> {
  const [key] = parseKeys(keys.publicKey, PUBLIC_PREFIX);
  const { suite, shared, enc } = await encapsulate(key.bytes);
  const prefix = messagePrefix(key.id, suite);
  const sealed = await sealRecords(
    await schedule(shared, suiteId(suite), infoOf(prefix, "")),
    splitRecords(new Uint8Array(content)),
  );
  return textOf(joinMessage(prefix, enc, sealed));
}
