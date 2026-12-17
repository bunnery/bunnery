/**
 * The wire format of an encrypted channel, held to fixed vectors
 * (`fixtures/channel.json`) and to a second implementation of it: the one
 * below, written from the README's words with `@hpke/core` and Node's own
 * HKDF and AES-GCM, and nothing of this package. Both halves of this package
 * must read and write the very bytes it does.
 */
import { Buffer } from "node:buffer";
import { createCipheriv, hkdfSync } from "node:crypto";
import {
  Aes256Gcm,
  CipherSuite,
  DhkemX25519HkdfSha256,
  HkdfSha256,
} from "@hpke/core";
import { XWing } from "@hpke/hybridkem-x-wing";
import { describe, expect, it } from "bun:test";
import { acceptAnswer, sealHello } from "../lib/channel";
import { createEncryptor } from "../lib";
import { decodeFrame, encodeFrame } from "../lib/channelFormat";
import { readMessage } from "../lib/format";
import { formatKey, PRIVATE_PREFIX } from "../lib/keys";
import { createDecryptor, generateEncryptionKeys } from "../lib/server";
import { acceptHello, channelSession } from "../lib/server/channel";
import { internalsOf } from "../lib/server/decryptor";
import fixture from "./fixtures/channel.json";
import { hex, toHex, withoutMlKem } from "./helpers";

const { keyId, audience, path, query, subprotocol } = fixture;
/** The secret a private key stands for. A published test key, used nowhere else. */
const secret = hex(fixture.secret);
const privateKey = formatKey(PRIVATE_PREFIX, keyId, secret);
const address = { path, query, subprotocol };

/** The messages of each direction: text, then, from the client, bytes. */
const CLIENT = ["héllo ✓", hex("00ff10"), ""];
const SERVER = ["wörld", "", "x".repeat(40)];

const parts = () => ({ kdf: new HkdfSha256(), aead: new Aes256Gcm() });
const SUITES = [
  {
    name: "x25519" as const,
    number: 1,
    kem: () => new DhkemX25519HkdfSha256(),
  },
  { name: "mlkem768-x25519" as const, number: 2, kem: () => new XWing() },
];

/** A frame's plain bytes, as the README lays them out. */
const plain = (message: string | Uint8Array): Buffer =>
  typeof message === "string"
    ? Buffer.concat([Buffer.from([0]), Buffer.from(message)])
    : Buffer.concat([Buffer.from([1]), message]);

/** The second implementation: a whole connection, from the fixture's fixed randomness. */
async function connection({ number, kem, name }: (typeof SUITES)[number]) {
  const { publicKey, randomness, answerNonce } = fixture.suites[name];
  const suite = new CipherSuite({ ...parts(), kem: kem() });
  const prefix = Buffer.concat([
    Buffer.from([0x42, 0x58, 1, number, keyId.length]),
    Buffer.from(keyId),
  ]);
  const info = Buffer.concat([
    Buffer.from("bunnery/encryption/1\0"),
    prefix,
    Buffer.from(audience),
  ]);
  const sender = await suite.createSenderContext({
    recipientPublicKey: await suite.kem.deserializePublicKey(hex(publicKey)),
    info: new Uint8Array(info),
    ekm: hex(randomness),
  });
  const head = Buffer.from(
    JSON.stringify({ c: path, q: query, sp: subprotocol }),
  );
  const headLength = Buffer.alloc(2);
  headLength.writeUInt16BE(head.length);
  const record = await sender.seal(
    new Uint8Array(Buffer.concat([headLength, head])),
    new Uint8Array([1]),
  );
  const recordLength = Buffer.alloc(4);
  recordLength.writeUInt32BE(record.byteLength);
  const enc = Buffer.from(sender.enc);
  const exported = Buffer.from(
    await sender.export(
      new TextEncoder().encode("bunnery/encryption/1 channel"),
      32,
    ),
  );
  const derive = (info: string, bytes: number): Buffer =>
    Buffer.from(
      hkdfSync(
        "sha256",
        exported,
        Buffer.concat([enc, hex(answerNonce)]),
        info,
        bytes,
      ),
    );
  /** Seals frame `index` of a direction. */
  const seal = (side: string, index: number, content: Uint8Array): string => {
    const nonce = derive(`${side} nonce`, 12);
    nonce.writeUInt32BE((nonce.readUInt32BE(8) ^ index) >>> 0, 8);
    const cipher = createCipheriv(
      "aes-256-gcm",
      derive(`${side} key`, 32),
      nonce,
    );
    return Buffer.concat([
      cipher.update(content),
      cipher.final(),
      cipher.getAuthTag(),
    ]).toString("hex");
  };
  const vector = {
    publicKey,
    randomness,
    hello: Buffer.concat([
      prefix,
      enc,
      recordLength,
      new Uint8Array(record),
    ]).toString("hex"),
    secret: exported.toString("hex"),
    answerNonce,
    answer: `42580181${answerNonce}${seal("server", 0, Buffer.from([2]))}`,
    client: CLIENT.map((message, index) =>
      seal("client", index, plain(message)),
    ),
    server: SERVER.map((message, index) =>
      seal("server", index + 1, plain(message)),
    ),
  };
  return { vector, seal };
}

const keys = createDecryptor({ keys: privateKey, audience });
const { open } = internalsOf(keys, "test");

describe.each(SUITES)("a channel's vectors, $name", (suite) => {
  const vector = fixture.suites[suite.name];

  it("are what a second implementation writes", async () => {
    expect((await connection(suite)).vector).toEqual(vector);
  });

  it("the server opens the hello, and reads and writes the same frames", async () => {
    const { content, ...exchange } = await open(hex(vector.hello));
    expect(content.length).toBeGreaterThan(0);
    const session = channelSession(exchange, hex(vector.answerNonce));
    expect(toHex(session.answer)).toBe(vector.answer);
    expect(
      vector.client.map((frame) => {
        const opened = session.open(hex(frame));
        return typeof opened === "string" ? opened : new Uint8Array(opened);
      }),
    ).toEqual(CLIENT);
    expect(SERVER.map((text) => toHex(session.seal(text)))).toEqual(
      vector.server,
    );
    // And the hello is accepted for its own address, with a nonce of the
    // server's: never the same answer twice.
    const real = await acceptHello(open, hex(vector.hello), address);
    if (typeof real === "string") throw new Error(real);
    expect(toHex(real.answer)).not.toBe(vector.answer);
    expect(real.answer).toHaveLength(vector.answer.length / 2);
  });

  it("the client reads the answer, and reads and writes the same frames", async () => {
    const {
      suite: number,
      enc,
      exporterSecret,
    } = await open(hex(vector.hello));
    const link = await acceptAnswer(
      { suite: number, enc, exporterSecret },
      hex(vector.answer).buffer,
    );
    const sealed: string[] = [];
    for (const message of CLIENT)
      sealed.push(toHex(await link.seal(encodeFrame(message))));
    expect(sealed).toEqual(vector.client);
    const read: unknown[] = [];
    for (const frame of vector.server)
      read.push(decodeFrame(await link.open(hex(frame))));
    expect(read).toEqual(SERVER);
  });

  it("an answer that accepts nothing is refused, though its keys are right", async () => {
    const { seal } = await connection(suite);
    const exchange = await open(hex(vector.hello));
    const answer = (content: number[]) =>
      hex(
        `42580181${vector.answerNonce}${seal("server", 0, Buffer.from(content))}`,
      ).buffer;
    expect(await acceptAnswer(exchange, answer([2]))).toBeDefined(); // control
    for (const content of [[0], [1, 2], [2, 2], []])
      await expect(acceptAnswer(exchange, answer(content))).rejects.toThrow(
        "DECRYPTION_FAILED",
      );
  });

  it("a frame of another type is refused, though its keys are right", async () => {
    const { seal } = await connection(suite);
    const read = async (content: number[]) => {
      const exchange = await open(hex(vector.hello));
      const session = channelSession(exchange, hex(vector.answerNonce));
      return session.open(hex(seal("client", 0, Buffer.from(content))));
    };
    expect(await read([0, 65])).toBe("A"); // control
    // Acceptance, an unknown type, text that is not UTF-8, and nothing.
    for (const content of [[2], [3, 65], [0, 0xff], []])
      await expect(read(content)).rejects.toMatchObject({ code: "MALFORMED" });
  });

  it("no byte of the hello, the answer or a frame can change", async () => {
    const changed = (text: string, at: number) => {
      const bytes = hex(text);
      bytes[at] ^= 1 << (at % 8);
      return bytes;
    };
    /** Which bytes may change, by what reads them. */
    const survivors = async (
      text: string,
      read: (bytes: Uint8Array<ArrayBuffer>) => Promise<unknown>,
    ) => {
      await read(hex(text)); // control
      const found: number[] = [];
      for (let at = 0; at < text.length / 2; at++)
        await read(changed(text, at)).then(
          () => found.push(at),
          () => {},
        );
      return found;
    };
    expect(
      await survivors(vector.hello, async (bytes) => {
        const answered = await acceptHello(open, bytes, address);
        if (typeof answered === "string") throw new Error(answered);
      }),
    ).toEqual([]);
    const exchange = await open(hex(vector.hello));
    expect(
      await survivors(vector.answer, (bytes) =>
        acceptAnswer(exchange, bytes.buffer),
      ),
    ).toEqual([]);
    expect(
      await survivors(vector.client[0], async (bytes) =>
        channelSession(exchange, hex(vector.answerNonce)).open(bytes),
      ),
    ).toEqual([]);
    expect(
      await survivors(vector.server[0], async (bytes) =>
        (await acceptAnswer(exchange, hex(vector.answer).buffer)).open(bytes),
      ),
    ).toEqual([]);
  }, 30_000);

  it("the hello is refused for any other address", async () => {
    for (const other of [
      { path: "/rooms/café" },
      { query: "" },
      { query: `${query}&` },
      { subprotocol: undefined },
      { subprotocol: "chat.v2" },
    ])
      expect(
        await acceptHello(open, hex(vector.hello), { ...address, ...other }),
      ).toBe("WRONG_ROUTE");
  });

  it("the client's own hello has the shape the vector has", async () => {
    const pair = generateEncryptionKeys({ id: keyId });
    const { "~seal": seal } = createEncryptor({
      publicKeys: pair.publicKey,
      audience,
    }) as unknown as { "~seal": Parameters<typeof sealHello>[0] };
    const make = () =>
      sealHello(seal, `wss://api.test${path}?${query}`, [subprotocol]);
    const { message } = await (suite.number === 1
      ? withoutMlKem(make)
      : make());
    const header = readMessage(message);
    expect(header.suite as number).toBe(suite.number);
    expect(message).toHaveLength(vector.hello.length / 2);
    const other = internalsOf(
      createDecryptor({ keys: pair.privateKey, audience }),
      "test",
    );
    const [sent, fixed] = [
      (await other.open(message)).content,
      (await open(hex(vector.hello))).content,
    ];
    expect(toHex(sent)).toBe(toHex(fixed));
  });
});
