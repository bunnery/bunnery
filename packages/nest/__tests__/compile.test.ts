/**
 * A Nest app on @bunnery/nest runs as a `bun build --compile` executable,
 * started from a directory with no `node_modules` above it: the adapter's
 * reads of the installed Nest (the `@Validate` schema-pipe check, the
 * capability probes) are constant `require`s, which the bundler embeds,
 * where `createRequire(import.meta.url)` left them to run time
 * (oven-sh/bun#50327) and every `@Validate` route answered 500.
 *
 * Nest's own optional transports (`@nestjs/microservices`' clients, the
 * socket.io platform) are marked external, as an app that does not use them
 * builds. The negative control (`fixtures/compiled-app/control.ts`) builds
 * the `createRequire` form, and it must fail. A few seconds in all.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import {
  nestDropsNilUploadOptions,
  nestRouteDestReplacesStorage,
} from "../lib/interceptors";

const packageDir = join(import.meta.dir, "..");
const fixtures = join(import.meta.dir, "fixtures", "compiled-app");
const work = mkdtempSync(join(os.tmpdir(), "bunnery-nest-compile-"));

/**
 * What Nest's optional transports load (Nest 11's and 12's), which an app
 * without them leaves out.
 */
const NEST_OPTIONAL = [
  "@nestjs/platform-socket.io",
  "@grpc/grpc-js",
  "@grpc/proto-loader",
  "@nats-io/transport-node",
  "amqp-connection-manager",
  "amqplib",
  "ioredis",
  "kafkajs",
  "mqtt",
  "nats",
];

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

/** Whether any directory from `dir` up holds a `node_modules`. */
function hasNodeModulesAbove(dir: string): boolean {
  for (let at = dir; ; at = dirname(at)) {
    if (existsSync(join(at, "node_modules"))) {
      return true;
    }
    if (dirname(at) === at) {
      return false;
    }
  }
}

/** Builds `fixture` with `bun build --compile`, then runs it from `work`. */
function buildAndRun(fixture: string): {
  exitCode: number;
  stdout: string;
  out: string;
} {
  const outfile = join(work, fixture);
  const built = Bun.spawnSync(
    [
      process.execPath,
      "build",
      "--compile",
      ...NEST_OPTIONAL.flatMap((name) => ["--external", name]),
      join(fixtures, `${fixture}.ts`),
      "--outfile",
      outfile,
    ],
    { cwd: packageDir, stdout: "pipe", stderr: "pipe" },
  );
  expect(built.exitCode, built.stderr.toString()).toBe(0);
  const ran = Bun.spawnSync([outfile], {
    cwd: work,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 30_000,
  });
  return {
    exitCode: ran.exitCode ?? -1,
    stdout: ran.stdout.toString(),
    out: `${ran.stdout.toString()}${ran.stderr.toString()}`,
  };
}

describe("a compiled Nest app", () => {
  test("runs where no node_modules can be found", () => {
    expect(hasNodeModulesAbove(work)).toBe(false);
  });

  test("validates with @Validate, and probes Nest as the source does", () => {
    const { exitCode, stdout, out } = buildAndRun("app");
    // The app prints one line on stdout; anything else (a dependency's
    // logging on stderr) is shown when it fails.
    expect(stdout.trim(), out).toBe(
      JSON.stringify({
        answers: [200, 400],
        dropsNil: nestDropsNilUploadOptions(),
        destReplaces: nestRouteDestReplacesStorage(),
      }),
    );
    expect(exitCode).toBe(0);
  }, 120_000);

  test("negative control: createRequire of @nestjs/common fails", () => {
    const { exitCode, out } = buildAndRun("control");
    expect(exitCode).not.toBe(0);
    expect(out).toContain("Cannot find");
  }, 120_000);
});
