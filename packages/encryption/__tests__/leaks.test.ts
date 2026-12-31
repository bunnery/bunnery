/**
 * A secret sent through `encryptedRoute()`, and one sent back, are found
 * nowhere between the two sides: not in a request or a reply, not in the
 * server's log, and not in an error, its fields or its causes. In production
 * mode, because @bunnery/common logs nothing under test. Each place is also
 * searched in a run without encryption, or with the secret put there, which
 * must find it: the search would otherwise prove nothing.
 */
import { Buffer } from "node:buffer";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";

const SECRET = "marker-4242-4242";
const REPLY = "marker-of-the-reply";
/** In the address of some requests: readable on the way, and nowhere else. */
const QUERY = "marker-of-the-query";

/** What one run of the fixture left to be seen. */
interface Seen {
  /** Its output: the server's log. */
  log: string;
  /** The requests and the replies. */
  wire: string;
  /** The errors. */
  errors: string;
  /**
   * Each outcome's status, and whether it came back encrypted (`null` when it
   * broke off): in an app without an error handler, then in one with it.
   */
  passes: Record<string, [number, boolean] | null>[];
}

const folder = mkdtempSync(join(tmpdir(), "bunnery-encryption-leaks-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** Runs the fixture. */
async function run(mode: "encrypted" | "plain" | "control"): Promise<Seen> {
  const output = join(folder, `${mode}.json`);
  const child = Bun.spawn({
    cmd: [
      process.execPath,
      join(import.meta.dir, "fixtures/leaks.fixture.ts"),
      mode,
      SECRET,
      REPLY,
      QUERY,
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
  if (code !== 0) throw new Error(`the fixture failed: ${err}`);
  const { wire, errors, passes } = (await Bun.file(output).json()) as {
    wire: string[];
    errors: string[];
    passes: Seen["passes"];
  };
  return {
    log: out + err,
    wire: wire.join("\n"),
    errors: errors.join("\n"),
    passes,
  };
}

/** Which of `secrets` the text holds, in any usual spelling. */
function found(text: string, secrets = [SECRET, REPLY]): string[] {
  return secrets.filter((secret) =>
    [
      secret,
      btoa(secret).slice(0, -2),
      Buffer.from(secret).toString("hex"),
      JSON.stringify([...Buffer.from(secret)]).slice(1, -1),
    ].some((spelling) => text.includes(spelling)),
  );
}

describe("a secret", () => {
  let encrypted: Seen;
  let plain: Seen;
  let control: Seen;
  beforeAll(async () => {
    [encrypted, plain, control] = await Promise.all([
      run("encrypted"),
      run("plain"),
      run("control"),
    ]);
  }, 60_000);

  it("goes through every outcome, each one encrypted that is the app's", () => {
    const expected: Seen["passes"][number] = {
      success: [200, true],
      "a stream": [200, true],
      "validation: zod": [400, true],
      "validation: zodEnum": [400, true],
      "validation: valibot": [400, true],
      "validation: arktype": [400, true],
      "validation: yup": [400, true],
      "validation: an unknown key": [400, true],
      "a thrown handler": [500, true],
      "a handler that throws half way": null,
      // Answered before any response exists: it has no body.
      "no such route": [404, false],
      "JSON that does not parse": [400, true],
      "a thrown handler, with a query": [500, true],
      "JSON that does not parse, with a query": [400, true],
      // Refused, so not accepted: those are not encrypted.
      "another query": [400, false],
      "JSON cut short": [400, true],
      "/later: a word": [400, true],
      "/later: cut short": [400, true],
      "/later-by-option: a word": [400, true],
      "/later-by-option: cut short": [400, true],
      "a body too large": [413, true],
      "an upload that does not parse": [500, true],
      "an upload too large": [413, true],
      "an upload": [200, true],
      "a damaged message": [400, false],
    };
    expect(encrypted.passes).toEqual([expected, expected]);
  });

  it("is not in what goes between the two sides", () => {
    expect(found(encrypted.wire)).toEqual([]);
    expect(encrypted.wire.length).toBeGreaterThan(10_000);
    expect(found(plain.wire)).toEqual([SECRET, REPLY]); // control
  });

  it("is not in the server's log", () => {
    expect(found(encrypted.log)).toEqual([]);
    expect(encrypted.log).toContain("the payment service is down"); // it logs
    expect(found(control.log)).toEqual([SECRET, REPLY]); // control
    // Without encryption too: @bunnery/common logs a refused body's error
    // without the body and, in production, without the parser's reason.
    expect(found(plain.log)).toEqual([]);
  });

  it("in the query is in no log and no error", () => {
    const queries = [QUERY];
    expect(found(encrypted.log + encrypted.errors, queries)).toEqual([]);
    expect(found(encrypted.wire, queries)).toEqual(queries); // it was sent
    expect(found(control.log, queries)).toEqual(queries); // control
  });

  it("is not in an error, its fields or its causes", () => {
    expect(found(encrypted.errors)).toEqual([]);
    expect(encrypted.errors).toContain("timeout"); // causes are read
    expect(found(plain.errors)).toContain(SECRET); // control
  });
});
