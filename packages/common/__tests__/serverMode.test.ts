/**
 * When a server is in Bun's development mode: only when it is asked for, so a
 * deploy without `NODE_ENV` never shows Bun's error page. In child processes,
 * since it depends on the flags and the environment a process started with.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { serverMode } from "../lib/utils/serverMode";

const LIB = join(import.meta.dir, "..", "lib");
const NEST = join(import.meta.dir, "..", "..", "nest", "lib");

/** Reports the mode of an adapter's server, and whether a second one can take its port. */
const fixture = (adapter: string) => `
import { BunHttpAdapter } from ${JSON.stringify(adapter)};
const server = JSON.parse(process.env.SERVER_OPTIONS);
const quiet = { info() {}, log() {}, warn() {}, error() {}, debug() {}, trace() {}, fatal() {}, verbose() {} };
const make = () => { const made = new BunHttpAdapter(0, { server: { id: null, ...server } }); made.setLogger?.(quiet); return made; };
const first = make();
await first.listen(0);
const second = make();
const shared = await second.listen(first.server.port).then(() => true, () => false);
console.log("RESULT " + JSON.stringify([first.server.development, shared]));
process.exit(0);
`;

let dir: string;
const files: Record<string, string> = {};
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "server-mode-"));
  for (const [name, lib] of [
    ["common", LIB],
    ["nest", NEST],
  ]) {
    files[name] = join(dir, `${name}.ts`);
    await Bun.write(files[name], fixture(join(lib, "BunHttpAdapter.ts")));
  }
});
afterAll(() => rm(dir, { recursive: true, force: true }));

/** Starts the fixture, and answers whether its server is in development, and shares its port. */
async function run(
  name: string,
  flag: string | undefined,
  nodeEnv: string | undefined,
  options: object = {},
): Promise<unknown> {
  const child = Bun.spawn(
    [process.execPath, ...(flag === undefined ? [] : [flag]), files[name]],
    {
      env: {
        ...process.env,
        NODE_ENV: nodeEnv,
        SERVER_OPTIONS: JSON.stringify(options),
      },
      stdout: "pipe",
      stderr: "pipe",
      // `--hot` keeps a process that threw.
      timeout: 15_000,
    },
  );
  const [out, err] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  const line = /^RESULT (.*)$/m.exec(out)?.[1];
  if (line === undefined) throw new Error(`no result: ${out}${err}`);
  return JSON.parse(line);
}

describe.each(["common", "nest"])("the server of @bunnery/%s", (name) => {
  it.each([
    [undefined, undefined, {}, false],
    [undefined, "development", {}, false],
    ["--hot", undefined, {}, true],
    ["--watch", undefined, {}, true],
    ["--hot", "production", {}, false],
    // What the application says wins.
    [undefined, undefined, { development: true }, true],
    [undefined, "production", { development: true }, true],
    ["--hot", undefined, { development: false }, false],
  ] as const)(
    "flag %s, NODE_ENV %s, options %j: development is %j",
    async (flag, nodeEnv, options, development) => {
      const [mode, shared] = (await run(name, flag, nodeEnv, options)) as [
        boolean,
        boolean,
      ];
      expect(mode).toBe(development);
      // A port in use is an error, where nobody asked for production.
      if (nodeEnv !== "production") expect(shared).toBeFalse();
    },
    20_000,
  );

  it("shares its port when it is asked to", async () => {
    expect(await run(name, undefined, undefined, { reusePort: true })).toEqual([
      false,
      true,
    ]);
  }, 20_000);
});

describe("serverMode()", () => {
  it("leaves the port to Bun in production, and to who asks", () => {
    const previous = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "production";
      expect(serverMode()).toEqual({ development: false });
      process.env.NODE_ENV = "test";
      expect(serverMode()).toEqual({ development: false, reusePort: false });
      expect(serverMode({ reusePort: true })).toEqual({ development: false });
      expect(serverMode({ development: { hmr: false } })).toEqual({
        development: { hmr: false },
      });
    } finally {
      process.env.NODE_ENV = previous;
    }
  });
});
