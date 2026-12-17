/**
 * A secret that an encrypted gateway is sent, and that it writes back in every
 * way there is, is found nowhere between the two sides: not in a message, not
 * in a close reason, not in the log and not in the error of a write that is
 * refused. In a process of its own in production mode, with Nest's logger.
 * The same gateway without `@Encrypted()`, and one that goes around the
 * adapter, are the controls: the search must find it there.
 */
import { Buffer } from "node:buffer";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";

const SECRET = "marker-4242-4242";

const folder = mkdtempSync(join(tmpdir(), "bunnery-nest-gateway-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** What one run left to be seen. */
interface Seen {
  /** The process's output. */
  log: string;
  /** Every message between the two sides. */
  wire: string[];
  /** How the proxy saw each connection end. */
  closes: { reason: string }[];
  /** The errors of the writes that were refused. */
  refused: string[];
  /** What each event was answered with. */
  outcomes: Record<string, unknown>;
}

/** Runs the fixture. */
async function run(mode: "encrypted" | "plain" | "native"): Promise<Seen> {
  const output = join(folder, `${mode}.json`);
  const child = Bun.spawn({
    cmd: [
      process.execPath,
      join(import.meta.dir, "fixtures/encryption-gateway-leaks/server.ts"),
      mode,
      SECRET,
      output,
    ],
    cwd: join(import.meta.dir, ".."),
    env: { ...process.env, NODE_ENV: "production" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    child.stdout.text(),
    child.stderr.text(),
    child.exited,
  ]);
  if (code !== 0)
    throw new Error(`The fixture failed (${code}):\n${out}${err}`);
  return { ...((await Bun.file(output).json()) as Seen), log: out + err };
}

/** Whether the text holds the secret, in any usual spelling. */
function holds(text: string | string[]): boolean {
  const all = [text].flat().join("\n");
  return [
    SECRET,
    btoa(SECRET).slice(0, -2),
    Buffer.from(SECRET).toString("hex"),
    JSON.stringify([...Buffer.from(SECRET)]).slice(1, -1),
  ].some((spelling) => all.includes(spelling));
}

describe("a secret on an encrypted gateway", () => {
  let encrypted: Seen;
  let plain: Seen;
  let native: Seen;
  beforeAll(async () => {
    [encrypted, plain, native] = await Promise.all([
      run("encrypted"),
      run("plain"),
      run("native"),
    ]);
  }, 60_000);

  it("is written in every way, and arrives as from a plain gateway", () => {
    const { stranger, close, ...outcomes } = encrypted.outcomes;
    const { close: plainClose, ...same } = plain.outcomes;
    expect(outcomes).toEqual(same);
    expect(outcomes).toEqual({
      return: ["packet"],
      observable: ["packet", "exception"],
      ack: ["packet"],
      value: ["packet"],
      exception: ["exception"],
      crash: ["exception"],
      schema: ["exception"],
      emits: ["packet"],
      raw: ["raw", "raw", "raw", "raw", "raw"],
      publish: ["raw", "raw", "packet"],
      other: 7,
    });
    expect(stranger).toEqual([1008, "ENCRYPTION_REQUIRED", 0]);
    expect(close).toEqual([4001, ""]);
    expect(plainClose).toEqual([4001, SECRET]); // control
  });

  it("is in no message between the two sides", () => {
    expect(encrypted.wire.length).toBeGreaterThan(40);
    expect(holds(encrypted.wire)).toBe(false);
    const all = encrypted.wire
      .filter((message) => !message.includes("nothing of ours"))
      .join("\n");
    // Nor is anything else of the protocol, or the gateway's own words.
    for (const word of ["type", "data", "exception", "refused", "/leaks"])
      expect(all).not.toContain(word);
    expect(holds(plain.wire)).toBe(true); // control
    expect(native.wire.filter((message) => holds(message))).toEqual([
      `around ${SECRET}`,
    ]); // control
    // And its client does not take that for a message.
    expect(native.outcomes.native).toEqual([4700, "ENCRYPTION_FAILED"]);
  });

  it("is in no close reason", () => {
    expect(encrypted.closes.map(({ reason }) => reason)).toEqual([
      "ENCRYPTION_UNAVAILABLE",
      "",
      "ENCRYPTION_REQUIRED",
      expect.stringMatching(/^(Server closed|Connection ended)$/), // Bun's
    ]);
    expect(holds(JSON.stringify(encrypted.closes))).toBe(false);
    expect(holds(JSON.stringify(plain.closes))).toBe(true); // control
  });

  it("is not in the log, nor in the error of a write that is refused", () => {
    expect(encrypted.log).toContain("the vault is down"); // it logs
    expect(encrypted.log).toContain("the payment service is down");
    expect(holds(encrypted.log)).toBe(false);
    expect(encrypted.refused).toHaveLength(3);
    expect(holds(encrypted.refused)).toBe(false);
  });
});
