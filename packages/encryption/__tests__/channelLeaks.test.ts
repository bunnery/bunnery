/**
 * A secret sent over an encrypted channel, and one sent back, are found
 * nowhere between the two sides: not in a frame, not in either side's log,
 * not in a close reason and not in an error. In production mode, because
 * @bunnery/common logs little under test. Each place is also searched in a run
 * without encryption, or with the secret put there, which must find it: the
 * search would otherwise prove nothing.
 */
import { Buffer } from "node:buffer";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";

const SECRET = "marker-4242-4242";
const REPLY = "marker-of-the-reply";

/** What one run of the fixture left to be seen. */
interface Seen {
  /** Its output: both sides' log. */
  log: string;
  /** Every message between them. */
  wire: string[];
  /** The client's errors. */
  errors: string[];
  /** How the proxy saw each connection end. */
  closes: unknown[];
  /** What each request ended with. */
  outcomes: Record<string, string>;
}

const folder = mkdtempSync(join(tmpdir(), "bunnery-encryption-channel-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** Runs the fixture. */
async function run(mode: "encrypted" | "plain"): Promise<Seen> {
  const output = join(folder, `${mode}.json`);
  const child = Bun.spawn({
    cmd: [
      process.execPath,
      join(import.meta.dir, "fixtures/channelLeaks.fixture.ts"),
      mode,
      SECRET,
      REPLY,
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
  if (code !== 0) throw new Error(`the fixture failed: ${out}${err}`);
  return { ...((await Bun.file(output).json()) as Seen), log: out + err };
}

/** Which secrets the text holds, in any usual spelling. */
function found(text: string | string[]): string[] {
  const all = [text].flat().join("\n");
  return [SECRET, REPLY].filter((secret) =>
    [
      secret,
      btoa(secret).slice(0, -2),
      Buffer.from(secret).toString("hex"),
      JSON.stringify([...Buffer.from(secret)]).slice(1, -1),
    ].some((spelling) => all.includes(spelling)),
  );
}

describe("a secret on an encrypted channel", () => {
  let encrypted: Seen;
  let plain: Seen;
  beforeAll(async () => {
    [encrypted, plain] = await Promise.all([run("encrypted"), run("plain")]);
  }, 60_000);

  it("goes through everything a channel does", () => {
    expect(encrypted.outcomes).toEqual({
      success: "answered",
      "invalid data": "ChannelError",
      "another type": "ChannelError",
      // The server logs it and answers nothing, as on a plain channel.
      "a handler that throws": "RequestTimeoutError",
      published: "heard",
      "damaged, to the server": "DisconnectedError",
      "damaged, to the client": "DisconnectedError",
    });
    expect(plain.outcomes["a handler that throws"]).toBe("RequestTimeoutError");
    expect(encrypted.closes.length).toBeGreaterThanOrEqual(2);
  });

  it("is in no message between the two sides", () => {
    expect(encrypted.wire.length).toBeGreaterThan(15);
    expect(found(encrypted.wire)).toEqual([]);
    // Nor are the channel's own names.
    for (const name of ['"type"', "paid", "VALIDATION", "/pay/a"])
      expect(encrypted.wire.join("\n")).not.toContain(name);
    expect(found(plain.wire)).toEqual([SECRET, REPLY]); // control
    expect(plain.wire.join("\n")).toContain('"type"'); // control
  });

  it("is in no close reason", () => {
    expect(found(JSON.stringify(encrypted.closes))).toEqual([]);
    expect(JSON.stringify(encrypted.closes)).toContain("ENCRYPTION_FAILED");
  });

  it("is not in either side's log", () => {
    expect(found(encrypted.log)).toEqual([]);
    expect(encrypted.log).toContain("ENCRYPTION_FAILED"); // the client logs
    expect(encrypted.log).toContain("the vault is down"); // the server does
    expect(found(plain.log)).toEqual([SECRET, REPLY]); // control
  });

  it("is in no error of the client", () => {
    expect(encrypted.errors.length).toBeGreaterThan(5);
    expect(found(encrypted.errors)).toEqual([]);
    expect(found(plain.errors)).toEqual([SECRET, REPLY]); // control
  });
});
