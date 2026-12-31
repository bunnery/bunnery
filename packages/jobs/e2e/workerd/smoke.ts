/**
 * The Cloudflare adapter in the real runtime: `createCloudflareHandler()`
 * bundled for workerd, run by miniflare on a loopback port the OS picks, and
 * held to the conformance kit over that socket. The kit's fake platform
 * proves the adapter's mapping; this proves the executor runs in workerd at
 * all (its globals, WebCrypto, `ctx.waitUntil`, streamed bodies) and that the
 * secret is read from `env`.
 *
 * Then the control: the same Worker with a different secret in `env` must
 * fail, so a pass is not the kit passing whatever it reaches.
 *
 * Run `bun install --frozen-lockfile` here first, then `bun run smoke`.
 * Exits 0 when the Worker conforms and the control fails, 1 otherwise.
 */
import process from "node:process";
import { Miniflare } from "miniflare";
import {
  assertConformance,
  conformRemoteExecutor,
} from "../../lib/remote/testing";

/** A placeholder secret, 32 bytes or more, for this run only. */
const SECRET = "workerd-smoke-placeholder-secret-0001";

/** The Worker's source: an executor with the echo handler the kit needs. */
const WORKER = `
import { createCloudflareHandler } from ${JSON.stringify(
  new URL("../../lib/remote/adapters/cloudflare.ts", import.meta.url).pathname,
)};
export default createCloudflareHandler({
  secret: (env) => env.BUN_JOBS_SECRET,
  name: "workerd-smoke",
  handlers: { echo: (job) => job.data },
});
`;

/** Bundles the Worker for workerd: one ES module, nothing left to resolve. */
async function bundle(): Promise<string> {
  const dir = new URL("./.build/", import.meta.url).pathname;
  const entry = `${dir}worker.ts`;
  await Bun.write(entry, WORKER);
  const result = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    format: "esm",
    throw: false,
  });
  if (!result.success) {
    throw new AggregateError(result.logs, "the Worker did not bundle");
  }
  return await result.outputs[0]!.text();
}

/** Starts the Worker with `secret` in its `env`; returns its URL and a stop. */
async function start(
  script: string,
  secret: string,
): Promise<{ url: URL; stop: () => Promise<void> }> {
  const mf = new Miniflare({
    host: "127.0.0.1",
    port: 0,
    telemetry: { enabled: false },
    // The built-in `cf` object, not one fetched from Cloudflare (and cached
    // in a `.wrangler/` folder in the working directory) on every start.
    cf: false,
    workers: [
      {
        config: {
          name: "executor",
          compatibilityDate: "2026-12-01",
          manifest: {
            mainModule: "worker.js",
            modules: { "worker.js": { type: "esm", contents: script } },
          },
          env: { BUN_JOBS_SECRET: { type: "text", value: secret } },
        },
      },
    ],
  });
  const url = await mf.ready;
  return { url, stop: async () => await mf.dispose() };
}

/** Runs the smoke test and the control; resolves to the exit status. */
async function main(): Promise<number> {
  const script = await bundle();
  let failed = false;

  const worker = await start(script, SECRET);
  try {
    const report = await conformRemoteExecutor({
      url: new URL("/jobs", worker.url).href,
      secret: SECRET,
      echoName: "echo",
    });
    process.stdout.write(`${report.toMarkdown()}\n`);
    try {
      assertConformance(report);
    } catch (error) {
      failed = true;
      process.stderr.write(`The Worker does not conform: ${String(error)}\n`);
    }
  } finally {
    await worker.stop();
  }

  // The control: the kit signs with SECRET, the Worker reads another from env.
  const wrong = await start(script, "workerd-smoke-a-different-secret-0002");
  try {
    const report = await conformRemoteExecutor({
      url: new URL("/jobs", wrong.url).href,
      secret: SECRET,
      echoName: "echo",
    });
    if (report.ok) {
      failed = true;
      process.stderr.write(
        "The control passed: a Worker reading another secret from env conformed\n",
      );
    } else {
      process.stdout.write(
        "Control: a Worker with another secret fails, as it must\n",
      );
    }
  } finally {
    await wrong.stop();
  }

  return failed ? 1 : 0;
}

main().then(
  (status) => {
    process.exitCode = status;
  },
  (error: unknown) => {
    process.stderr.write(`${String(error)}\n`);
    process.exitCode = 1;
  },
);
