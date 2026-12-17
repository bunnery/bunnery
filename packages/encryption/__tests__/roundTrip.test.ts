/** A value encrypted with the public key comes back with the private one, and only there. */
import { Buffer } from "node:buffer";
import type { Encrypted } from "../lib/index";
import { describe, expect, it } from "bun:test";
import { readMessage, RECORD_BYTES, SUITE } from "../lib/format";
import { formatKey, parseKeys, PUBLIC_PREFIX } from "../lib/keys";
import { createEncryptor, EncryptionUnsupportedError } from "../lib/index";
import { createDecryptor } from "../lib/server";
import { bytesOf, outcome, pair, withoutMlKem } from "./helpers";

const keys = pair();
const encryptor = createEncryptor({ publicKeys: keys.publicKey });
const decryptor = createDecryptor({ keys: keys.privateKey });
const test = { purpose: "test" };

describe("encrypt, then decrypt", () => {
  it.each([
    ["a string", "4242 4242 4242 4242"],
    ["an empty string", ""],
    ["text beyond ASCII", "naïve ✓ 🦊 ﻿"],
    ["a number", -1.5],
    ["null", null],
    ["false", false],
    ["an object", { a: [1, { b: null }], "": "x" }],
  ])("%s", async (_name, value) => {
    const message = await encryptor.encrypt(value, test);
    expect(await decryptor.decrypt(message, test)).toEqual(value);
  });

  // Around the edges of a record: the head takes 33 bytes of the first one.
  it.each([0, 1, RECORD_BYTES - 40, RECORD_BYTES, 3 * RECORD_BYTES + 7])(
    "%d bytes, as bytes",
    async (length) => {
      const value = new Uint8Array(length);
      for (let i = 0; i < length; i++) value[i] = i % 251;
      const message = await encryptor.encrypt(value, test);
      const opened = (await decryptor.decrypt(message, test)) as Uint8Array;
      expect(opened).toBeInstanceOf(Uint8Array);
      expect(Bun.hash(opened)).toBe(Bun.hash(value));
      expect(opened.length).toBe(length);
    },
  );

  it("content that ends exactly on a record's edge", async () => {
    const overhead = 2 + JSON.stringify({ ...test, type: "bytes" }).length;
    for (const extra of [-1, 0, 1]) {
      const value = new Uint8Array(RECORD_BYTES - overhead + extra).fill(7);
      const message = await encryptor.encrypt(value, test);
      expect(await decryptor.decrypt(message, test)).toEqual(value);
    }
  });

  it("an ArrayBuffer, and a view into a larger buffer", async () => {
    const whole = new Uint8Array([1, 2, 3, 4, 5]);
    for (const [value, expected] of [
      [whole.buffer, whole],
      [whole.subarray(1, 3), new Uint8Array([2, 3])],
    ] as const) {
      const message = await encryptor.encrypt(value, test);
      expect(await decryptor.decrypt(message, test)).toEqual(expected);
    }
  });

  it("gives another message each time, and shows neither the value nor the purpose", async () => {
    const value = "MARKER-the-secret-value";
    const first = await encryptor.encrypt(value, { purpose: "MARKER-use" });
    const second = await encryptor.encrypt(value, { purpose: "MARKER-use" });
    expect(first).not.toBe(second);
    const leaks = (text: string): boolean =>
      new TextDecoder("latin1").decode(bytesOf(text)).includes("MARKER");
    expect(leaks(first)).toBe(false);
    // Negative control: the search does find it in an unencrypted message.
    expect(leaks(btoa(value).replaceAll("=", ""))).toBe(true);
  });

  it("carries its value's type, which a plain string does not have", async () => {
    const message: Encrypted<string> = await encryptor.encrypt("x", test);
    // @ts-expect-error a plain string is not an encrypted one
    const plain: Encrypted<string> = "x";
    // @ts-expect-error nor is an encrypted number an encrypted string
    const other: Encrypted<string> = await encryptor.encrypt(1, test);
    expect([message, plain, other]).toHaveLength(3);
  });
});

describe("what it refuses to encrypt", () => {
  it.each([
    ["undefined", undefined],
    ["a function", () => 1],
    ["a Blob", new Blob(["x"])],
    ["a File", new File(["x"], "x.txt")],
    ["another typed array", new Uint16Array(2)],
  ])("%s, rather than losing it", async (_name, value) => {
    await expect(encryptor.encrypt(value, test)).rejects.toThrow(
      "encrypt() takes a JSON value, a Uint8Array or an ArrayBuffer",
    );
  });

  it.each([undefined, {}, { purpose: "" }, { purpose: "x".repeat(257) }])(
    "a purpose of %p, on both sides",
    async (options) => {
      const wrong = options as { purpose: string };
      await expect(encryptor.encrypt("x", wrong)).rejects.toThrow(
        "purpose must be",
      );
      const message = await encryptor.encrypt("x", test);
      await expect(decryptor.decrypt(message, wrong)).rejects.toThrow(
        "purpose must be",
      );
    },
  );
});

describe("what a message is bound to", () => {
  it("its purpose", async () => {
    const message = await encryptor.encrypt("x", { purpose: "card" });
    expect(await outcome(decryptor, message, "card")).toBe("opened");
    expect(await outcome(decryptor, message, "iban")).toBe("WRONG_PURPOSE");
  });

  it("its audience", async () => {
    const message = await createEncryptor({
      publicKeys: keys.publicKey,
      audience: "shop",
    }).encrypt("x", test);
    const opens = (audience?: string): Promise<string> =>
      outcome(createDecryptor({ keys: keys.privateKey, audience }), message);
    expect(await opens("shop")).toBe("opened");
    expect(await opens("blog")).toBe("DECRYPTION_FAILED");
    expect(await opens()).toBe("DECRYPTION_FAILED");
    expect(() =>
      createDecryptor({ keys: keys.privateKey, audience: "" }),
    ).toThrow("audience must be");
  });

  it("its key", async () => {
    const message = await encryptor.encrypt("x", test);
    const sameId = createDecryptor({ keys: pair().privateKey });
    const otherId = createDecryptor({ keys: pair("other").privateKey });
    expect(await outcome(sameId, message)).toBe("DECRYPTION_FAILED");
    expect(await outcome(otherId, message)).toBe("UNKNOWN_KEY");
  });
});

describe("a browser that cannot encrypt", () => {
  /** Runs `body` with `crypto.subtle` replaced. */
  async function withSubtle(
    subtle: unknown,
    body: () => Promise<void>,
  ): Promise<void> {
    Object.defineProperty(crypto, "subtle", {
      value: subtle,
      configurable: true,
    });
    try {
      await body();
    } finally {
      Reflect.deleteProperty(crypto, "subtle");
    }
  }

  it("says the page must be served over HTTPS", async () => {
    await withSubtle(undefined, async () => {
      const error = await encryptor.encrypt("x", test).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(EncryptionUnsupportedError);
      expect(error).toMatchObject({ reason: "insecure-context" });
    });
    expect(typeof crypto.subtle.encrypt).toBe("function");
  });

  it("says the browser is too old", async () => {
    const generateKey = (): Promise<never> =>
      Promise.reject(new DOMException("no", "NotSupportedError"));
    await withSubtle({ generateKey }, async () => {
      const error = await encryptor.encrypt("x", test).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(EncryptionUnsupportedError);
      expect(error).toMatchObject({ reason: "algorithm" });
    });
  });
});

describe("post-quantum protection", () => {
  const strict = createDecryptor({
    keys: keys.privateKey,
    requirePostQuantum: true,
  });
  const suiteOf = (message: string) => readMessage(bytesOf(message)).suite;

  it("is used where the platform has ML-KEM", async () => {
    const message = await encryptor.encrypt("x", test);
    expect(suiteOf(message)).toBe(SUITE.hybrid);
    expect(await outcome(strict, message)).toBe("opened");
  });

  it("gives way to X25519 alone where it has not, which the server may refuse", async () => {
    const message = await withoutMlKem(() => encryptor.encrypt("x", test));
    expect(suiteOf(message)).toBe(SUITE.classic);
    expect(await outcome(decryptor, message)).toBe("opened");
    expect(await outcome(strict, message)).toBe("POST_QUANTUM_REQUIRED");
  });

  it("gives way too where the methods exist without the algorithm", async () => {
    const real = crypto.subtle.importKey.bind(crypto.subtle);
    const importKey = (format: string, ...rest: unknown[]) =>
      format === "raw-public"
        ? Promise.reject(new DOMException("no", "NotSupportedError"))
        : (real as (...args: unknown[]) => Promise<CryptoKey>)(format, ...rest);
    Object.defineProperty(crypto.subtle, "importKey", {
      value: importKey,
      configurable: true,
    });
    try {
      const message = await encryptor.encrypt("x", test);
      expect(suiteOf(message)).toBe(SUITE.classic);
    } finally {
      Reflect.deleteProperty(crypto.subtle, "importKey");
    }
  });

  it("is never dropped because the key is damaged", async () => {
    // ML-KEM's public key is numbers below 3329 in 12 bits each: all ones is not one.
    const bytes = parseKeys(keys.publicKey, PUBLIC_PREFIX)[0].bytes;
    bytes.fill(0xff, 0, 1184);
    const damaged = createEncryptor({
      publicKeys: formatKey(PUBLIC_PREFIX, "test", bytes),
    });
    const error = await damaged.encrypt("x", test).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TypeError);
  });

  it.each(["DataError", "OperationError", "TypeError"])(
    "is never dropped because of a %s",
    async (name) => {
      const real = crypto.subtle.importKey.bind(crypto.subtle);
      Object.defineProperty(crypto.subtle, "importKey", {
        value: (format: string, ...rest: unknown[]) =>
          format === "raw-public"
            ? Promise.reject(new DOMException("no", name))
            : (real as (...args: unknown[]) => Promise<CryptoKey>)(
                format,
                ...rest,
              ),
        configurable: true,
      });
      try {
        const result = await encryptor.encrypt("x", test).catch(() => "threw");
        expect(result).toBe("threw");
      } finally {
        Reflect.deleteProperty(crypto.subtle, "importKey");
      }
    },
  );

  it("is not left out by a requirePostQuantum that is not a boolean", () => {
    expect(() =>
      createDecryptor({
        keys: keys.privateKey,
        requirePostQuantum: "true" as unknown as boolean,
      }),
    ).toThrow("must be true or false");
  });

  it("is counted for each key", async () => {
    const counted = createDecryptor({ keys: keys.privateKey });
    await outcome(counted, await encryptor.encrypt("x", test));
    await outcome(
      counted,
      await withoutMlKem(() => encryptor.encrypt("x", test)),
    );
    expect(counted.stats()[0]).toMatchObject({ opened: 2, postQuantum: 1 });
  });

  it("uses another X25519 key than the messages without it", () => {
    const bytes = parseKeys(keys.publicKey, PUBLIC_PREFIX)[0].bytes;
    expect(bytes.length).toBe(1248);
    expect(bytes.slice(1184, 1216)).not.toEqual(bytes.slice(1216));
  });
});

describe("a value JSON would empty", () => {
  it.each([
    ["a Map", new Map([["a", 1]])],
    ["a Set", new Set([1])],
    ["a promise nobody awaited", Promise.resolve("4242")],
    ["a Blob in an object", { file: new Blob(["x"]) }],
    ["bytes in a list", [new Uint8Array(2)]],
    ["a Buffer in an object", { bytes: Buffer.from("x") }],
  ])("is refused: %s", async (_name, value) => {
    const error = await encryptor.encrypt(value, test).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TypeError);
  });

  it("but a class's own object and a Date go as JSON has them", async () => {
    class Card {
      /** The number. */
      number = "4242";
    }
    const sent = { card: new Card(), at: new Date(0) };
    const message = await encryptor.encrypt(sent, test);
    expect(await decryptor.decrypt(message, test)).toEqual({
      card: { number: "4242" },
      at: "1970-01-01T00:00:00.000Z",
    });
  });
});
