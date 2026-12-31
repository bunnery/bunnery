/**
 * The executor on Deno: `createHttpHandler()` bundled into one ES module,
 * served by `Deno.serve` on a loopback port the OS picks, and held to the
 * conformance kit over that socket, with the handlers tier on. This proves
 * the executor runs on Deno at all (its globals, WebCrypto, streamed
 * bodies, `Deno.env`), not only under Bun.
 *
 * Then the control: the same server with a different secret must fail, so a
 * pass is not the kit passing whatever it reaches.
 *
 * Deno is the npm `deno` package, pinned in `package.json`. Its postinstall
 * is not trusted and not needed: this folder's `node_modules/.bin/deno`, run
 * once with `--version`, links the platform package's binary into the `deno`
 * package's folder, which is what the postinstall would do. The servers then
 * run that binary itself, because the bin is a Node script that waits on
 * Deno and passes no signal on: stopping it would leave the server running.
 * Deno's own cache goes in `.build/deno-dir`, never the home directory.
 *
 * Run `bun install --frozen-lockfile` here first, then `bun run smoke`.
 * Exits 0 when the executor conforms and the control fails, 1 otherwise.
 */
import process from "node:process";
import {
  assertConformance,
  conformRemoteExecutor,
} from "../../lib/remote/testing";

/** A placeholder secret, 32 bytes or more, for this run only. */
const SECRET = "deno-smoke-placeholder-secret-00001";

/** This folder. */
const HERE = new URL("./", import.meta.url).pathname;

/** The handler names of the executors' contract, as the kit's `handlers` option takes them. */
const CONTRACT = {
  progress: "progress",
  fail: "fail",
  fatal: "fatal",
  slow: "slow",
} as const;

/** The server's source: the executor, with echo and the executors' handler contract. */
const SERVER = `
import { createHttpHandler } from ${JSON.stringify(
  new URL("../../lib/remote/adapters/http.ts", import.meta.url).pathname,
)};
class UnrecoverableJobError extends Error {
  name = "UnrecoverableJobError";
}
const pause = (ms, signal) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, Math.max(ms, 1));
    signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });
const handler = createHttpHandler({
  secret: Deno.env.get("BUN_JOBS_SECRET"),
  name: "deno-smoke",
  handlers: {
    echo: (job) => job.data,
    progress: async (job) => {
      await job.updateProgress(50);
      await job.log("half way");
      return { done: true };
    },
    fail: (job) => {
      throw new Error(job.data?.message ?? "failed");
    },
    fatal: () => {
      throw new UnrecoverableJobError("fatal");
    },
    slow: async (job, ctx) => {
      const { ms = 1000, everyMs } = job.data ?? {};
      const begun = Date.now();
      let reported = 0;
      while (Date.now() - begun < ms && !ctx.signal.aborted) {
        await pause(Math.min(everyMs ?? ms, ms - (Date.now() - begun), 50), ctx.signal);
        if (everyMs !== undefined && Date.now() - begun >= (reported + 1) * everyMs) {
          reported += 1;
          await job.updateProgress(Math.min(99, Math.round(((Date.now() - begun) / ms) * 100)));
        }
      }
      if (ctx.signal.aborted) throw new Error("cancelled");
      return { slept: ms };
    },
  },
});
Deno.serve(
  {
    hostname: "127.0.0.1",
    port: 0,
    onListen: ({ hostname, port }) =>
      console.log(JSON.stringify({ listening: "http://" + hostname + ":" + port })),
  },
  handler,
);
`;

/** Bundles the server: one ES module, nothing left to resolve, no Node or Bun module in it. */
async function bundle(): Promise<string> {
  const entry = `${HERE}.build/server.ts`;
  await Bun.write(entry, SERVER);
  const result = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    format: "esm",
    throw: false,
  });
  if (!result.success) {
    throw new AggregateError(result.logs, "the server did not bundle");
  }
  const path = `${HERE}.build/server.js`;
  await Bun.write(path, await result.outputs[0].text());
  return path;
}

/** Deno's own binary, linked in by the npm bin on its first run; its version is printed. */
async function denoBinary(): Promise<string> {
  const bin = Bun.spawn([`${HERE}node_modules/.bin/deno`, "--version"], {
    env: { ...process.env, DENO_NO_UPDATE_CHECK: "1" },
    stdout: "pipe",
    stderr: "inherit",
  });
  const version = await new Response(bin.stdout).text();
  if ((await bin.exited) !== 0) {
    throw new Error(
      "node_modules/.bin/deno failed: run `bun install --frozen-lockfile` here",
    );
  }
  process.stdout.write(`${version.split("\n")[0]}\n`);
  const binary = `${HERE}node_modules/deno/deno`;
  if (!(await Bun.file(binary).exists())) {
    throw new Error(`${binary} is missing after the bin's first run`);
  }
  return binary;
}

/** Starts the server on Deno with `secret` in its environment; returns its URL and a stop. */
async function start(
  deno: string,
  script: string,
  secret: string,
): Promise<{ url: string; stop: () => Promise<void> }> {
  const child = Bun.spawn(
    [
      deno,
      "run",
      "--allow-net=127.0.0.1",
      "--allow-env=BUN_JOBS_SECRET",
      "--no-prompt",
      script,
    ],
    {
      env: {
        ...process.env,
        BUN_JOBS_SECRET: secret,
        DENO_DIR: `${HERE}.build/deno-dir`,
        DENO_NO_UPDATE_CHECK: "1",
      },
      stdout: "pipe",
      stderr: "inherit",
    },
  );
  const reader = child.stdout.getReader();
  let text = "";
  while (!text.includes("\n")) {
    const { done, value } = await reader.read();
    if (done) {
      throw new Error(`Deno exited before it listened (${await child.exited})`);
    }
    text += new TextDecoder().decode(value);
  }
  reader.releaseLock();
  const { listening } = JSON.parse(text.slice(0, text.indexOf("\n"))) as {
    listening: string;
  };
  return {
    url: `${listening}/jobs`,
    stop: async () => {
      child.kill();
      await child.exited;
    },
  };
}

/** Runs the smoke test and the control; resolves to the exit status. */
async function main(): Promise<number> {
  const deno = await denoBinary();
  const script = await bundle();
  let failed = false;

  const server = await start(deno, script, SECRET);
  try {
    const report = await conformRemoteExecutor({
      url: server.url,
      secret: SECRET,
      echoName: "echo",
      handlers: CONTRACT,
    });
    process.stdout.write(`${report.toMarkdown()}\n`);
    try {
      assertConformance(report);
    } catch (error) {
      failed = true;
      process.stderr.write(
        `The executor on Deno does not conform: ${String(error)}\n`,
      );
    }
  } finally {
    await server.stop();
  }

  // The control: the kit signs with SECRET, the server reads another.
  const wrong = await start(
    deno,
    script,
    "deno-smoke-a-different-secret-00002",
  );
  try {
    const report = await conformRemoteExecutor({
      url: wrong.url,
      secret: SECRET,
      echoName: "echo",
    });
    if (report.ok) {
      failed = true;
      process.stderr.write(
        "The control passed: a server with another secret conformed\n",
      );
    } else {
      process.stdout.write(
        "Control: a server with another secret fails, as it must\n",
      );
    }
  } finally {
    await wrong.stop();
  }

  return failed ? 1 : 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`${String(error)}\n`);
    process.exitCode = 1;
  },
);
