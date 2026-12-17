/**
 * A secret sent to an `@Encrypted()` route is found nowhere between the two
 * sides, and not in what Nest and @bunnery/common log, whatever goes wrong
 * after it was opened. In a process of its own in production mode, with
 * Nest's own logger. Each place is also searched in a run without encryption,
 * or with an error that quotes the body, which must find it.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterAll, describe, expect, it } from "bun:test";

const SECRET = "marker-4242-4242";

const folder = mkdtempSync(join(tmpdir(), "bunnery-nest-encryption-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** What one run left to be seen: its output, what passed, and how each request ended. */
interface Seen {
  /** The process's output. */
  log: string;
  /** Every request and reply. */
  wire: string;
  /** Each reply's status, and whether it was encrypted. */
  outcomes: Record<string, [status: number, encrypted: boolean]>;
}

/** Runs the fixture. */
async function run(mode: "encrypted" | "plain" | "control"): Promise<Seen> {
  const output = join(folder, `${mode}.json`);
  const child = Bun.spawn({
    cmd: [
      process.execPath,
      join(import.meta.dir, "fixtures/encryption-leaks/server.ts"),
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
  const { wire, outcomes } = (await Bun.file(output).json()) as Seen;
  return { log: out + err, wire, outcomes };
}

describe("a secret", () => {
  it("is in nothing that passed, and in no log", async () => {
    const [encrypted, plain, control] = await Promise.all([
      run("encrypted"),
      run("plain"),
      run("control"),
    ]);
    const statuses: Record<string, number> = {
      success: 201,
      "a pipe": 400,
      "a schema": 400,
      "a handler that throws": 500,
      "JSON that does not parse": 400,
      "JSON cut short": 400,
      "a body too large": 413,
      "an upload": 201,
      "an upload over its limit": 413,
      "a file of another field": 400,
    };
    expect(encrypted.outcomes).toEqual(
      Object.fromEntries(
        Object.entries(statuses).map(([name, status]) => [
          name,
          // Refused before it is opened, by its size.
          [status, name !== "a body too large"],
        ]),
      ),
    );
    expect(encrypted.wire).not.toContain(SECRET);
    expect(plain.wire).toContain(SECRET); // control
    expect(encrypted.log).toContain("the payment service is down"); // it logs
    expect(encrypted.log).not.toContain(SECRET);
    expect(control.log).toContain(SECRET); // control
  }, 30_000);
});
