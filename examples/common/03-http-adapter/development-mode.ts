/**
 * Development mode: `Bun.serve`'s error page with your source and paths, and
 * HTML imports reloaded as you edit. The adapter turns it on only when asked.
 *
 * ```bash
 * bun 03-http-adapter/development-mode.ts
 * ```
 *
 * - `bun server.ts`: off, whatever `NODE_ENV` says. So a deploy that forgets
 *   `NODE_ENV` is in production.
 * - `bun --hot` and `bun --watch`: on, unless `NODE_ENV` is `production`.
 * - `server: { development: true }` turns it on, and `false` off, however the
 *   app starts.
 * - A port in use is still an error; `server: { reusePort: true }` lets
 *   several servers share one (on Linux; Bun ignores it on macOS and
 *   Windows, and the example skips that step there).
 * - Each start is a child process running `helpers/dev-mode-app.ts`, which
 *   prints what `Bun.serve` was given and exits.
 */
import process from "node:process";
import { BunHttpAdapter } from "@bunnery/common";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Development mode: off unless asked for");

const APP = `${import.meta.dir}/helpers/dev-mode-app.ts`;

/** Starts the app with `flags` and `env`; answers its `development` line. */
async function start(
  flags: string[],
  env: Record<string, string | undefined>,
): Promise<string> {
  const child = Bun.spawn([process.execPath, ...flags, APP], {
    env: { ...process.env, NODE_ENV: undefined, DEV_OPTION: undefined, ...env },
    stdout: "pipe",
    stderr: "ignore",
  });
  // Under --watch and --hot the process waits for an edit after the app
  // exits, so read the one line and stop it.
  const reader = child.stdout.getReader();
  let text = "";
  const deadline = Date.now() + 15_000;
  while (!text.includes("\n") && Date.now() < deadline) {
    const { value, done } = await reader.read();
    if (done) break;
    text += new TextDecoder().decode(value);
  }
  child.kill();
  await child.exited;
  return text.trim().replace(/^development=/, "");
}

/* ------------------------------------------------------------------ */
step("bun server.ts: off, whatever NODE_ENV says");

checkEqual("NODE_ENV unset", await start([], {}), "false");
checkEqual(
  "NODE_ENV=development",
  await start([], { NODE_ENV: "development" }),
  "false",
);

/* ------------------------------------------------------------------ */
step("bun --watch and bun --hot: on, unless NODE_ENV is production");

checkEqual("--watch", await start(["--watch"], {}), "true");
checkEqual("--hot", await start(["--hot"], {}), "true");
checkEqual(
  "--watch with NODE_ENV=production",
  await start(["--watch"], { NODE_ENV: "production" }),
  "false",
);

/* ------------------------------------------------------------------ */
step("server: { development } wins, however it starts");

checkEqual(
  "development: true under bun",
  await start([], { DEV_OPTION: "true" }),
  "true",
);
checkEqual(
  "development: false under --watch",
  await start(["--watch"], { DEV_OPTION: "false" }),
  "false",
);

/* ------------------------------------------------------------------ */
step("A port in use; reusePort lets two servers share it");

if (process.platform !== "linux") {
  console.log("skipped: Bun honours reusePort on Linux only");
} else {
  const first = new BunHttpAdapter(0, {
    logger: () => {},
    server: { reusePort: true },
  });
  await first.listen(0, "127.0.0.1");
  const port = first.listeningPort;

  const plain = new BunHttpAdapter(0, { logger: () => {} });
  let refused = "bound";
  try {
    await plain.listen(port, "127.0.0.1");
  } catch (error) {
    refused = error instanceof Error ? error.message : String(error);
  }
  show("without reusePort", refused);
  check("a second server without it is refused", refused !== "bound", refused);
  await plain.close().catch(() => undefined);

  const second = new BunHttpAdapter(0, {
    logger: () => {},
    server: { reusePort: true },
  });
  await second.listen(port, "127.0.0.1");
  checkEqual(
    "with reusePort on both, the second binds the same port",
    second.listeningPort,
    port,
  );
  await Promise.all([first.close(), second.close()]);
}

summary();
