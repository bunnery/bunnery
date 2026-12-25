/**
 * `sealField()`, `openField()` and `fieldKeyRing()` of
 * `@bunnery/cache/encryption`: one value sealed for a row's column, bound
 * to where it belongs, a key rotated, and the 4.2.0 upgrade for values a
 * `Buffer` key sealed under 3.3.0 to 4.1.0. Then the `"raw"` codec, whose
 * reads are each a copy of their own.
 *
 * ```bash
 * bun 01-core/sealed-fields.ts
 * ```
 *
 * - `bind` ties a sealed value to its row and column: copied to another
 *   row it fails to open (`CacheDecryptError`, reason `"auth"`).
 * - **Rotation.** The first key seals; the others still open.
 *   `fieldKeyId(sealed)` names the key a value was sealed with, for
 *   choosing what to seal again (it is not authenticated).
 * - **The 4.2.0 upgrade.** Versions 3.3.0 to 4.1.0 sealed under 32 zero
 *   bytes when the key was a `Buffer`. Give the key a new id, keep the old
 *   id on the zero bytes until every value is sealed again, then drop it.
 */
import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import { createCache, memoryDriver } from "@bunnery/cache";
import {
  fieldKeyId,
  fieldKeyRing,
  openField,
  sealField,
} from "@bunnery/cache/encryption";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Sealing one field, and the raw codec");

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const keyA = randomBytes(32);
const keyB = randomBytes(32);
const where = (id: string) => ({
  purpose: "app/accounts",
  bind: ["accounts", id, "apiSecret"],
});

/* ------------------------------------------------------------------ */
step("Sealed for one row's column");

const ring = fieldKeyRing([{ id: "2026-11", key: keyA }]);
const sealed = sealField("the secret of account 42", ring, where("42"));
check("a Uint8Array", sealed instanceof Uint8Array);
checkEqual(
  "opens where it was sealed",
  text(openField(sealed, ring, where("42"))),
  "the secret of account 42",
);
await checkRejects(
  "copied to account 43: auth",
  () => openField(sealed, ring, where("43")),
  {
    name: "CacheDecryptError",
    message: /auth/,
  },
);
await checkRejects(
  "under another purpose: auth",
  () =>
    openField(sealed, ring, {
      purpose: "app/billing",
      bind: ["accounts", "42", "apiSecret"],
    }),
  { name: "CacheDecryptError", message: /auth/ },
);

/* ------------------------------------------------------------------ */
step("Rotation: the new key first, the old one still opens");

const rotated = fieldKeyRing([
  { id: "2026-12", key: keyB },
  { id: "2026-11", key: keyA },
]);
checkEqual(
  "the old value still opens",
  text(openField(sealed, rotated, where("42"))),
  "the secret of account 42",
);
const resealed = sealField(
  openField(sealed, rotated, where("42")),
  rotated,
  where("42"),
);
checkEqual(
  "fieldKeyId names the key of each",
  [fieldKeyId(sealed), fieldKeyId(resealed)],
  ["2026-11", "2026-12"],
);
await checkRejects(
  "a key that left the ring: unknown-key",
  () =>
    openField(
      sealed,
      fieldKeyRing([{ id: "2026-12", key: keyB }]),
      where("42"),
    ),
  {
    name: "CacheDecryptError",
    message: /unknown-key/,
  },
);

/* ------------------------------------------------------------------ */
step("Upgrading from 4.1.0 or earlier with a Buffer key");

// What 3.3.0 to 4.1.0 wrote for a Buffer key: sealed under 32 zero bytes.
const ZERO = new Uint8Array(32);
const yourKey = Buffer.from(keyA);
const written = sealField(
  "sealed by 4.1.0",
  fieldKeyRing([{ id: "main", key: ZERO }]),
  where("7"),
);
await checkRejects(
  "4.2.0 uses your key, so the old value is refused",
  () =>
    openField(
      written,
      fieldKeyRing([{ id: "main", key: yourKey }]),
      where("7"),
    ),
  {
    name: "CacheDecryptError",
    message: /auth/,
  },
);
const upgrade = fieldKeyRing([
  { id: "main-2", key: yourKey }, // a new id for the same key: it seals
  { id: "main", key: ZERO }, // the old id: it only opens
]);
const again = sealField(
  openField(written, upgrade, where("7")),
  upgrade,
  where("7"),
);
checkEqual("sealed again under main-2", fieldKeyId(again), "main-2");
const after = fieldKeyRing([{ id: "main-2", key: yourKey }]);
checkEqual(
  "and opens once the zero key is gone",
  text(openField(again, after, where("7"))),
  "sealed by 4.1.0",
);

/* ------------------------------------------------------------------ */
step('The "raw" codec: bytes and strings, each read its own copy');

// Without an l1: an l1 hands out the object it holds (see "Multi-tier").
const cache = createCache({
  driver: memoryDriver(),
  namespace: "raw-example",
  codec: "raw",
});
await cache.set("avatar", new Uint8Array([1, 2, 3]));
const first = (await cache.get("avatar")) as Uint8Array;
first[0] = 99;
const second = (await cache.get("avatar")) as Uint8Array;
show("reads", { first: [...first], second: [...second] });
checkEqual("changing one read leaves the next alone", [...second], [1, 2, 3]);
check("two reads, two arrays", first !== second);
await cache.set("greeting", "hello");
const greeting = await cache.get("greeting");
checkEqual(
  "a string reads back as its UTF-8 bytes",
  greeting instanceof Uint8Array ? text(greeting) : greeting,
  "hello",
);
await cache.close();

summary();
