/**
 * Two things that matter once an adapter app leaves the laptop: the hint
 * `listen()` logs inside a container, and an app compiled into one
 * executable with `bun build --compile`.
 *
 * ```bash
 * bun 03-http-adapter/deploying.ts
 * ```
 *
 * - **`listen()` with no hostname binds `127.0.0.1`.** Inside a container
 *   (`/.dockerenv`, `/run/.containerenv` or `KUBERNETES_SERVICE_HOST`)
 *   nothing outside it can reach that address, so the adapter logs once, at
 *   `info`, how to bind `0.0.0.0`. A hostname given, even `127.0.0.1`, means
 *   you chose it: no hint. Here `KUBERNETES_SERVICE_HOST` is set for the
 *   step and removed after it.
 * - **`bun build --compile`** turns `helpers/compiled-app.ts` into one
 *   executable, which starts and answers, validated routes included, run
 *   from a folder with no `node_modules`. `routeModulePath` is deprecated:
 *   nothing reads it, and in a compiled app it is a path inside the
 *   executable's own file system, not one on disk.
 * - The executable is built in a temporary folder, removed at the end, and
 *   stopped by its own process id.
 */
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { BunHttpAdapter, createTestLogger } from "@bunnery/common";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Deploying: the container hint and a compiled app");

/* ------------------------------------------------------------------ */
step("listen() inside a container");
const alreadyInContainer =
  existsSync("/.dockerenv") || existsSync("/run/.containerenv");
const { logger, events } = createTestLogger();
/** The hint lines logged so far. */
const hints = () =>
  events.filter(
    (event) => event.level === "info" && event.message.includes("0.0.0.0"),
  );

const chosen = new BunHttpAdapter(0, { logger });
process.env.KUBERNETES_SERVICE_HOST = "10.96.0.1";
try {
  await chosen.listen(0, "127.0.0.1");
  await chosen.close();
  checkEqual("a hostname given: no hint", hints().length, 0);

  const defaulted = new BunHttpAdapter(0, { logger });
  await defaulted.listen(0);
  await defaulted.close();
  show("the hint", hints()[0]?.message);
  check(
    'no hostname, in a container: one info line naming listen(port, "0.0.0.0")',
    hints().length === 1 && hints()[0].message.includes('"0.0.0.0")'),
    hints(),
  );
  const again = new BunHttpAdapter(0, { logger });
  await again.listen(0);
  await again.close();
  checkEqual("once per process", hints().length, 1);
} finally {
  delete process.env.KUBERNETES_SERVICE_HOST;
}
if (alreadyInContainer) console.log("(this machine is a container itself)");

/* ------------------------------------------------------------------ */
step("bun build --compile of an adapter app");
const work = await mkdtemp(join(tmpdir(), "bun-common-example-compile-"));
const binary = join(work, "app");
let app: ReturnType<typeof Bun.spawn> | undefined;
try {
  const build = Bun.spawnSync({
    cmd: [
      process.execPath,
      "build",
      "--compile",
      join(import.meta.dir, "helpers", "compiled-app.ts"),
      "--outfile",
      binary,
    ],
    stdout: "pipe",
    stderr: "pipe",
  });
  checkEqual("compiled", build.exitCode, 0);
  // Run from a folder with no node_modules: the executable carries it all.
  app = Bun.spawn({ cmd: [binary], cwd: work, stdout: "pipe", stderr: "pipe" });
  const reader = (app.stdout as ReadableStream<Uint8Array>).getReader();
  const first = await reader.read();
  reader.releaseLock();
  const started = JSON.parse(new TextDecoder().decode(first.value)) as {
    port: number;
    routeModulePath: string;
  };
  show("the executable started", started);
  const base = `http://127.0.0.1:${started.port}`;
  const greeted = await fetch(`${base}/greet?name=Ada`);
  checkEqual(
    "a validated route answers",
    [greeted.status, await greeted.json()],
    [200, { hello: "Ada" }],
  );
  const refused = await fetch(`${base}/greet`);
  await refused.body?.cancel();
  checkEqual("and refuses a bad query with 400, not 500", refused.status, 400);
  check(
    "routeModulePath (deprecated) is no path on disk",
    !existsSync(started.routeModulePath),
    started.routeModulePath,
  );
} finally {
  app?.kill();
  await app?.exited;
  await rm(work, { recursive: true, force: true });
}

summary();
