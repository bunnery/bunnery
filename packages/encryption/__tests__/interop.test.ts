/**
 * Against a third implementation, `@hpke/core` and its X-Wing, in both suites: a whole message it seals
 * opens here, and one sealed here opens there. It also pins the format's use
 * of HPKE (the `info`, the record numbering, the associated data), which the
 * RFC's vector cannot.
 */
import type { Suite } from "../lib/format";
import type { EncryptionKeys } from "../lib/server";
import { createHmac } from "node:crypto";
import {
  Aes256Gcm,
  CipherSuite,
  DhkemX25519HkdfSha256,
  HkdfSha256,
} from "@hpke/core";
import { XWing } from "@hpke/hybridkem-x-wing";
import { describe, expect, it } from "bun:test";
import { concat, utf8 } from "../lib/bytes";
import {
  decodeValue,
  encodeValue,
  infoOf,
  joinMessage,
  messagePrefix,
  readMessage,
  recordAad,
  REPLY_LABEL,
  splitRecords,
  SUITE,
} from "../lib/format";
import { suiteId } from "../lib/hpke";
import { createEncryptor } from "../lib/index";
import { createDecryptor } from "../lib/server";
import { internalsOf } from "../lib/server/decryptor";
import { exportSecret } from "../lib/server/hpke";
import { bytesOf, pair, textOf, withoutMlKem } from "./helpers";

/** Fresh for each suite: the library keeps the suite's id inside them. */
const parts = () => ({ kdf: new HkdfSha256(), aead: new Aes256Gcm() });
const suites = [
  {
    name: "MLKEM768-X25519",
    suite: SUITE.hybrid,
    hpke: new CipherSuite({ ...parts(), kem: new XWing() }),
  },
  {
    name: "X25519",
    suite: SUITE.classic,
    hpke: new CipherSuite({ ...parts(), kem: new DhkemX25519HkdfSha256() }),
  },
];

/** The recipient's keys for `suite`, as bytes: what the key's text stands for. */
function rawKeys(keys: EncryptionKeys, suite: Suite) {
  // Without the checksum.
  const bytes = bytesOf(keys.publicKey.split(".")[2]).slice(0, 1248);
  const secret = bytesOf(keys.privateKey.split(".")[2]).slice(0, 32);
  const label = suite === SUITE.hybrid ? "mlkem768-x25519" : "x25519";
  return {
    publicKey:
      suite === SUITE.hybrid ? bytes.slice(0, 1216) : bytes.slice(1216),
    // Derived here as the README describes, not with the package's code.
    privateKey: new Uint8Array(
      createHmac("sha256", secret)
        .update(`bunnery/encryption/1 ${label}`)
        .digest(),
    ),
  };
}

// Two records: more than 64 KiB.
const VALUE = { text: "naïve ✓ ".repeat(10_000) };

describe.each(suites)("@hpke, with $name", ({ suite, hpke }) => {
  it("opens what this package seals", async () => {
    const keys = pair();
    const encryptor = createEncryptor({
      publicKeys: keys.publicKey,
      audience: "interop",
    });
    const seal = () => encryptor.encrypt(VALUE, { purpose: "test" });
    const message = await (suite === SUITE.hybrid
      ? seal()
      : withoutMlKem(seal));
    const header = readMessage(bytesOf(message));
    const { prefix, enc, records } = header;
    expect(header.suite).toBe(suite);
    expect(records.length).toBeGreaterThan(1);
    const recipient = await hpke.createRecipientContext({
      recipientKey: await hpke.kem.deserializePrivateKey(
        rawKeys(keys, suite).privateKey,
      ),
      enc,
      info: infoOf(prefix, "interop"),
    });
    const opened: Uint8Array[] = [];
    for (const [index, record] of records.entries()) {
      const aad = recordAad(index === records.length - 1);
      opened.push(new Uint8Array(await recipient.open(record, aad)));
    }
    expect(decodeValue(concat(...opened), "test")).toEqual(VALUE);
  });

  it("seals what this package opens", async () => {
    const keys = pair();
    const prefix = messagePrefix(keys.id, suite);
    const sender = await hpke.createSenderContext({
      recipientPublicKey: await hpke.kem.deserializePublicKey(
        rawKeys(keys, suite).publicKey,
      ),
      info: infoOf(prefix, "interop"),
    });
    const records = splitRecords(encodeValue(VALUE, "test"));
    const sealed: Uint8Array[] = [];
    for (const [index, record] of records.entries()) {
      const aad = recordAad(index === records.length - 1);
      sealed.push(new Uint8Array(await sender.seal(record, aad)));
    }
    const message = textOf(
      joinMessage(prefix, new Uint8Array(sender.enc), sealed),
    );
    const decryptor = createDecryptor({
      keys: keys.privateKey,
      audience: "interop",
    });
    expect(await decryptor.decrypt(message, { purpose: "test" })).toEqual(
      VALUE,
    );
  });

  // The reply's key is derived from this export; `reply.test.ts` checks the
  // rest of the way against Node's HKDF.
  it("exports the same secret for the reply", async () => {
    const keys = pair();
    const prefix = messagePrefix(keys.id, suite);
    const sender = await hpke.createSenderContext({
      recipientPublicKey: await hpke.kem.deserializePublicKey(
        rawKeys(keys, suite).publicKey,
      ),
      info: infoOf(prefix, ""),
    });
    const message = joinMessage(prefix, new Uint8Array(sender.enc), [
      new Uint8Array(await sender.seal(utf8("x"), recordAad(true))),
    ]);
    const { open } = internalsOf(
      createDecryptor({ keys: keys.privateKey }),
      "test",
    );
    const opened = await open(message);
    expect(exportSecret(opened, suiteId(suite), utf8(REPLY_LABEL))).toEqual(
      new Uint8Array(await sender.export(utf8(REPLY_LABEL), 32)),
    );
  });
});
