/**
 * The English stream's memory claim, measured: an NDJSON file of 1,000,000
 * entries translated through a source's bulk helper with a fake translator,
 * each run in a process of its own (`fixtures/streamMemory.ts`), its peak
 * resident memory above its start sampled as it goes. The yardstick is the
 * translations' object built alone. Streamed, the peak stays within 1.8
 * times the yardstick (measured 1.27 to 1.47: 470 to 554 MB against 370 to
 * 377 MB, for an 88 MB file, Bun 1.5.0, the three runs side by side in the
 * second figure); with the English read whole first, the negative control,
 * it passes it (measured 2.27 to 2.33: 839 to 879 MB).
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../..");
const DIR = join(
  ROOT,
  "node_modules/.cache",
  `stream-memory-${process.pid}-${Date.now()}`,
);
const FILE = join(DIR, "en.ndjson");
const ENTRIES = 1_000_000;
const BOUND = 1.8;

/** Runs the fixture in `mode`; its peak and count. */
async function run(mode: string): Promise<{ peak: number; count: number }> {
  const child = Bun.spawn(
    [
      process.execPath,
      join(ROOT, "__tests__/fixtures/streamMemory.ts"),
      FILE,
      ...(mode ? [mode] : []),
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0)
    throw new Error(
      `the fixture (${mode || "streamed"}) exited ${code}: ${err}`,
    );
  return JSON.parse(out.trim().split("\n").at(-1)!) as {
    peak: number;
    count: number;
  };
}

beforeAll(async () => {
  mkdirSync(DIR, { recursive: true });
  const writer = Bun.file(FILE).writer();
  for (let i = 0; i < ENTRIES; i++) {
    void writer.write(
      `{"key":"area${i % 97}.key${i}","message":"Message number ${i} for {name}, with some text"}\n`,
    );
  }
  await writer.end();
  // Writing 88 MB takes about a second; on a loaded machine, past bun:test's 5 s.
}, 120_000);

afterAll(() => {
  rmSync(DIR, { recursive: true, force: true });
});

describe("the English stream", () => {
  it("translates a million entries holding the translations, not the English as well", async () => {
    const [yardstick, streamed, buffered] = await Promise.all([
      run("--result"),
      run(""),
      run("--buffered"),
    ]);
    const mb = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;
    const report = `file ${mb(Bun.file(FILE).size)}; translations alone ${mb(yardstick.peak)}; streamed ${mb(streamed.peak)}; read whole ${mb(buffered.peak)}`;
    console.log(report);
    expect([yardstick.count, streamed.count, buffered.count]).toEqual([
      ENTRIES,
      ENTRIES,
      ENTRIES,
    ]);
    expect(streamed.peak, report).toBeLessThan(yardstick.peak * BOUND);
    // Negative control: the English read whole first passes the bound.
    expect(buffered.peak, report).toBeGreaterThan(yardstick.peak * BOUND);
  }, 240_000);
});
