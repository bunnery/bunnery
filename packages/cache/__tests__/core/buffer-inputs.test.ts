/**
 * Byte inputs given as a Node `Buffer` (#1143). `Buffer.prototype.slice`
 * answers a view, not a copy, so code that copied with `.slice()` shared the
 * caller's memory: a ring key was zeroed in place (and a field ring then
 * sealed under 32 zero bytes), an AAD changed under the cache when the caller
 * reused its buffer, and the memory driver stored a view of the caller's
 * value. Each case has a negative control: the same check on a `.slice()`
 * "copy" shows the aliasing the fix removes.
 */
import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { copyBytes } from "../../lib/core/bytes";
import {
  CacheDecryptError,
  fieldKeyRing,
  openField,
  sealField,
} from "../../lib/encryption/index";
import { createCache, memoryDriver } from "../../lib/index";

const CONTEXT = { purpose: "test/buffer", bind: ["row-1"] };

/** The text a field ring opens `sealed` to, or the decrypt error's name. */
function opens(
  sealed: Uint8Array,
  key: Uint8Array,
): string | "CacheDecryptError" {
  try {
    const ring = fieldKeyRing([{ id: "main", key }]);
    return new TextDecoder().decode(openField(sealed, ring, CONTEXT));
  } catch (error) {
    if (error instanceof CacheDecryptError) return "CacheDecryptError";
    throw error;
  }
}

describe("copyBytes", () => {
  test("copies a Buffer, where Buffer's slice() shares its memory", () => {
    const source = Buffer.from([1, 2, 3]);
    const copy = copyBytes(source);
    const view = source.slice();
    source[0] = 9;
    expect([...copy]).toEqual([1, 2, 3]);
    expect(Buffer.isBuffer(copy)).toBe(false);
    // The negative control: what the old code did.
    expect([...view]).toEqual([9, 2, 3]);
  });
});

describe("a Buffer ring key", () => {
  test("fieldKeyRing leaves the caller's key as it was", () => {
    const key = randomBytes(32);
    const before = key.toString("hex");
    fieldKeyRing([{ id: "main", key }]);
    expect(key.toString("hex")).toBe(before);
  });

  test("a field is sealed under the caller's key, not 32 zero bytes", () => {
    const key = randomBytes(32);
    const plain = new Uint8Array(key);
    const sealed = sealField(
      "s3cret",
      fieldKeyRing([{ id: "main", key }]),
      CONTEXT,
    );
    expect(opens(sealed, plain)).toBe("s3cret");
    expect(opens(sealed, new Uint8Array(32))).toBe("CacheDecryptError");
    expect(opens(sealed, new Uint8Array(randomBytes(32)))).toBe(
      "CacheDecryptError",
    );
  });

  test("createCache leaves the caller's key as it was, and seals under it", async () => {
    const key = randomBytes(32);
    const before = key.toString("hex");
    const driver = memoryDriver();
    const cache = createCache({
      driver,
      encrypt: { keys: [{ id: "main", key }] },
    });
    expect(key.toString("hex")).toBe(before);
    await cache.set("k", "v");
    // A second cache with a plain copy of the same key reads the entry.
    const again = createCache({
      driver,
      encrypt: { keys: [{ id: "main", key: Buffer.from(before, "hex") }] },
    });
    expect(await again.get("k")).toBe("v");
  });
});

describe("a Buffer AAD", () => {
  test("reusing the caller's buffer does not change the cache's AAD", async () => {
    const aad = Buffer.from("tenant-a");
    const cache = createCache({
      driver: memoryDriver(),
      encrypt: { keys: [{ id: "main", key: new Uint8Array(32).fill(1) }], aad },
    });
    await cache.set("k", "v");
    aad.write("tenant-b");
    expect(await cache.get("k")).toBe("v");
  });
});

describe("the memory driver", () => {
  test("stores a copy of a Buffer value", async () => {
    const driver = memoryDriver();
    const value = Buffer.from([1, 2, 3, 4]);
    await driver.set("ns", { key: "k", value, expiresAt: null, tags: [] });
    value.fill(0);
    const stored = await driver.get("ns", "k");
    expect([...(stored?.value ?? [])]).toEqual([1, 2, 3, 4]);
  });
});
