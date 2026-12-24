import { describe, expect, it } from "bun:test";
import { Glob } from "bun";
import { join } from "node:path";

// helpers.ts's `testServer` is one server for the whole process. A serial
// `bun test --randomize` run shares it between files, so a file that stops it
// leaves every file after it with a stopped server whose `port` is 0 (seed
// 15525 failed response.test.ts's port assertion that way).

/** A call that stops or closes the shared server. */
const STOPS_SHARED_SERVER = /\btestServer\s*\.\s*(?:stop|close|unref)\s*\(/;

/** The test files (relative to `__tests__/`) whose code stops the shared server. */
async function filesStoppingSharedServer(dir: string): Promise<string[]> {
  const found: string[] = [];
  for await (const file of new Glob("**/*.{ts,tsx}").scan({ cwd: dir })) {
    if (file === "sharedTestServer.test.ts") continue;
    const text = await Bun.file(join(dir, file)).text();
    if (STOPS_SHARED_SERVER.test(text)) found.push(file);
  }
  return found.sort();
}

describe("the shared testServer", () => {
  it("is never stopped by a test file", async () => {
    expect(await filesStoppingSharedServer(import.meta.dir)).toEqual([]);
  });

  it("the guard finds a planted stop (negative control)", () => {
    expect(
      STOPS_SHARED_SERVER.test("afterAll(() => testServer.stop(true));"),
    ).toBe(true);
    expect(STOPS_SHARED_SERVER.test("await testServer . stop()")).toBe(true);
    expect(STOPS_SHARED_SERVER.test("await server.stop(true);")).toBe(false);
  });
});
