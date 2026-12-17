/** The key ring: its text form, rotation, loading and the command that makes keys. */
import { Buffer } from "node:buffer";
import { describe, expect, it, jest, spyOn } from "bun:test";
import { createEncryptor } from "../lib/index";
import { parseKeys, PRIVATE_PREFIX } from "../lib/keys";
import { createDecryptor, generateEncryptionKeys } from "../lib/server";
import { run } from "../lib/server/cli";
import { outcome, pair } from "./helpers";

const test = { purpose: "test" };
const [one, two, three] = [pair("one"), pair("two"), pair("three")];

/** A message for `keys`. */
function seal(keys: { publicKey: string }): Promise<string> {
  return createEncryptor({ publicKeys: keys.publicKey }).encrypt("x", test);
}

/** The message `body` throws. */
function thrown(body: () => unknown): string {
  try {
    body();
  } catch (error) {
    return error instanceof TypeError ? error.message : `not a TypeError`;
  }
  return "nothing";
}

describe("a key in the wrong place", () => {
  it("createEncryptor refuses a private key, and does not repeat it", () => {
    const message = thrown(() =>
      createEncryptor({ publicKeys: one.privateKey }),
    );
    expect(message).toContain(
      "A private key (bxk1.…) was given where a public key",
    );
    expect(message).not.toContain(one.privateKey.split(".")[2]);
  });

  it("createDecryptor refuses a public key", () => {
    expect(thrown(() => createDecryptor({ keys: one.publicKey }))).toContain(
      'A key here is "bxk1.',
    );
  });

  it.each([
    ["nothing", "", "No key was given"],
    ["an empty list", [], "No key was given"],
    ["white space", " \n", "No key was given"],
    ["other text", "hunter2", 'A key here is "bxk1.<id>'],
    ["no bytes", "bxk1.one.", 'A key here is "bxk1.<id>'],
    ["too few bytes", "bxk1.one.AAAA", 'A key here is "bxk1.<id>'],
    ["a fourth part", `${one.privateKey}.x`, 'A key here is "bxk1.<id>'],
    [
      "a bad id",
      one.privateKey.replace("one", "o/ne"),
      'A key here is "bxk1.<id>',
    ],
    ["an id twice", [one.privateKey, pair("one").privateKey], "same id"],
    ["an unset variable", undefined, "No key was given"],
  ])("createDecryptor refuses %s", (_name, keys, message) => {
    const error = thrown(() => createDecryptor({ keys: keys as string }));
    expect(error).toContain(message);
    if (error.includes("hunter2")) throw new Error("the text was repeated");
  });
});

describe("a key with one character changed", () => {
  it.each([
    [
      "public",
      one.publicKey,
      (key: string) => createEncryptor({ publicKeys: key }),
    ],
    [
      "private",
      one.privateKey,
      (key: string) => createDecryptor({ keys: key }),
    ],
  ])("is refused: %s", (_kind, key, use) => {
    const start = key.lastIndexOf(".") + 1;
    for (let at = start; at < key.length; at += 1 + ((key.length / 60) | 0)) {
      const other = key[at] === "A" ? "B" : "A";
      const changed = key.slice(0, at) + other + key.slice(at + 1);
      expect(thrown(() => use(changed))).toMatch(
        // The last character may also stop being canonical base64url.
        at === key.length - 1 ? /A key here is/ : /A key here is damaged/,
      );
    }
    // So is a changed id.
    expect(thrown(() => use(key.replace("one", "onf")))).toContain("damaged");
    expect(thrown(() => use(key))).toBe("nothing");
  });

  it("has the CRC-32 the README names", () => {
    const text = one.privateKey.split(".")[2];
    const bytes = Buffer.from(text, "base64url");
    const covered = Buffer.concat([
      Buffer.from("bxk1.one."),
      bytes.subarray(0, 32),
    ]);
    expect(bytes.readUInt32BE(32)).toBe(Bun.hash.crc32(covered));
  });
});

describe("rotation", () => {
  it("encrypts with the first key and decrypts with any", async () => {
    const decryptor = createDecryptor({
      keys: `${two.privateKey},\n ${one.privateKey}`,
    });
    const encryptor = createEncryptor({
      publicKeys: [two.publicKey, one.publicKey],
    });
    expect(await outcome(decryptor, await encryptor.encrypt("x", test))).toBe(
      "opened",
    );
    expect(decryptor.stats()).toEqual([
      {
        id: "two",
        current: true,
        opened: 1,
        postQuantum: 1,
        lastOpenedAt: expect.any(Number),
      },
      {
        id: "one",
        current: false,
        opened: 0,
        postQuantum: 0,
        lastOpenedAt: undefined,
      },
    ]);
    await outcome(decryptor, await seal(one));
    expect(decryptor.stats()[1]).toMatchObject({ id: "one", opened: 1 });
  });

  it("counts only what opened", async () => {
    const decryptor = createDecryptor({ keys: one.privateKey });
    await outcome(decryptor, await seal(pair("one")));
    await outcome(decryptor, "junk");
    expect(decryptor.stats()[0].opened).toBe(0);
  });
});

describe("keys from a function", () => {
  it("are loaded once, on the first use, however many ask", async () => {
    let calls = 0;
    const decryptor = createDecryptor({
      keys: async () => {
        calls++;
        await Bun.sleep(1);
        return one.privateKey;
      },
    });
    expect(decryptor.stats()).toEqual([]);
    expect(calls).toBe(0);
    const message = await seal(one);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => outcome(decryptor, message)),
    );
    expect(results).toEqual(Array.from({ length: 5 }, () => "opened"));
    expect(calls).toBe(1);
  });

  it("are loaded again for an unknown id, at most every 10 seconds", async () => {
    let now = 1_000_000;
    const clock = spyOn(performance, "now").mockImplementation(() => now);
    try {
      let calls = 0;
      let ring = [one.privateKey];
      const decryptor = createDecryptor({
        keys: () => {
          calls++;
          return ring;
        },
      });
      await outcome(decryptor, await seal(one));
      ring = [two.privateKey, one.privateKey];
      expect(await outcome(decryptor, await seal(two))).toBe("UNKNOWN_KEY");
      expect(calls).toBe(1); // too soon
      now += 10_000;
      expect(await outcome(decryptor, await seal(two))).toBe("opened");
      expect(calls).toBe(2);
      // Junk ids cannot make it load on every message.
      for (let i = 0; i < 5; i++) await outcome(decryptor, await seal(three));
      expect(calls).toBe(2);
      // A key's count survives the reload.
      expect(decryptor.stats().map(({ id, opened }) => [id, opened])).toEqual([
        ["two", 1],
        ["one", 1],
      ]);
    } finally {
      clock.mockRestore();
    }
  });

  it("that fail are the server's error at first, and keep the old ring later", async () => {
    let now = 1_000_000;
    const clock = spyOn(performance, "now").mockImplementation(() => now);
    try {
      let answer: () => string = () => {
        throw new Error("the vault is down");
      };
      const decryptor = createDecryptor({ keys: () => answer() });
      const message = await seal(one);
      await expect(decryptor.decrypt(message, test)).rejects.toThrow(
        "the vault is down",
      );
      answer = () => one.privateKey;
      now += 1000;
      expect(await outcome(decryptor, message)).toBe("opened");
      answer = () => {
        throw new Error("the vault is down");
      };
      now += 10_000;
      const error = (await decryptor
        .decrypt(await seal(two), test)
        .catch((e: unknown) => e)) as Error;
      expect(error).toMatchObject({ code: "UNKNOWN_KEY" });
      expect(error.cause).toMatchObject({ message: "the vault is down" });
      expect(await outcome(decryptor, message)).toBe("opened");
    } finally {
      clock.mockRestore();
    }
  });

  it("that fail at first are not asked again for a second", async () => {
    let now = 1_000_000;
    const clock = spyOn(performance, "now").mockImplementation(() => now);
    try {
      let calls = 0;
      const decryptor = createDecryptor({
        keys: () => {
          calls++;
          throw new Error("the vault is down");
        },
      });
      const message = await seal(one);
      const ask = () => decryptor.decrypt(message, test).catch(String);
      for (let i = 0; i < 20; i++)
        expect(await ask()).toBe("Error: the vault is down");
      expect(calls).toBe(1);
      now += 1000;
      await ask();
      expect(calls).toBe(2);
    } finally {
      clock.mockRestore();
    }
  });

  it("that never answer fail after 10 seconds, and can be asked again", async () => {
    const message = await seal(one);
    let calls = 0;
    const decryptor = createDecryptor({
      keys: () =>
        ++calls === 1 ? new Promise<string>(() => {}) : one.privateKey,
    });
    jest.useFakeTimers();
    let failed: Promise<string>;
    try {
      failed = decryptor.decrypt(message, test).then(String, String);
      jest.advanceTimersByTime(10_000);
    } finally {
      jest.useRealTimers();
    }
    expect(await failed).toContain("did not answer");
    const later = performance.now() + 1000;
    const clock = spyOn(performance, "now").mockImplementation(() => later);
    try {
      expect(await outcome(decryptor, message)).toBe("opened");
    } finally {
      clock.mockRestore();
    }
  });

  it("are loaded once by an encryptor, and again after a failure", async () => {
    let calls = 0;
    const encryptor = createEncryptor({
      publicKeys: () => {
        if (++calls === 1) throw new Error("offline");
        return one.publicKey;
      },
    });
    const decryptor = createDecryptor({ keys: one.privateKey });
    const failure = await encryptor.encrypt("x", test).catch((e: unknown) => e);
    expect(failure).toMatchObject({ message: "offline" });
    for (let i = 0; i < 3; i++)
      expect(await outcome(decryptor, await encryptor.encrypt("x", test))).toBe(
        "opened",
      );
    expect(calls).toBe(2);
  });
});

describe("generateEncryptionKeys", () => {
  it("makes a pair that works, with an id of today", async () => {
    const keys = generateEncryptionKeys();
    expect(keys.id).toMatch(/^\d{8}-[\da-f]{4}$/);
    expect(keys.privateKey).toStartWith(`bxk1.${keys.id}.`);
    expect(keys.publicKey).toStartWith(`bxp1.${keys.id}.`);
    expect(
      await outcome(
        createDecryptor({ keys: keys.privateKey }),
        await seal(keys),
      ),
    ).toBe("opened");
    expect(parseKeys(keys.privateKey, PRIVATE_PREFIX)[0].bytes).toHaveLength(
      32,
    );
  });

  it("refuses an id a message could not carry", () => {
    for (const id of ["", "a b", "a.b", "x".repeat(33)])
      expect(thrown(() => generateEncryptionKeys({ id }))).toContain(
        "A key id is",
      );
  });
});

describe("bunnery-encryption", () => {
  it("prints a pair as two environment lines", async () => {
    const child = Bun.spawn(
      [
        process.execPath,
        new URL("../lib/server/cli.ts", import.meta.url).pathname,
        "keygen",
        "--id",
        "cli",
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const text = await child.stdout.text();
    expect(await child.exited).toBe(0);
    expect(await child.stderr.text()).toBe("");
    const value = (name: string): string =>
      new RegExp(`^${name}=(\\S+)$`, "m").exec(text)![1];
    const message = await seal({ publicKey: value("ENCRYPTION_PUBLIC_KEY") });
    const decryptor = createDecryptor({
      keys: value("ENCRYPTION_PRIVATE_KEYS"),
    });
    expect(await outcome(decryptor, message)).toBe("opened");
  });

  it.each([[], ["rotate"], ["keygen", "x"], ["keygen", "--nope"]])(
    "answers %p with its usage",
    (...args) => {
      const { status, text } = run(args.filter((a) => a !== undefined));
      expect(status).toBe(2);
      expect(text).toContain("Usage: bunnery-encryption keygen");
    },
  );

  it("says what is wrong with an id, and answers --help", () => {
    expect(run(["keygen", "--id", "a b"])).toMatchObject({ status: 2 });
    expect(run(["keygen", "--id", "a b"]).text).toContain("A key id is");
    expect(run(["--help"]).status).toBe(0);
  });
});
