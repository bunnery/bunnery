import process from "node:process";
import { closeApp } from "./lifecycle";

/**
 * Starts the app on `PORT` and `HOST`, and stops it cleanly on Ctrl-C or
 * SIGTERM: the server first, then what the app opened (`src/lifecycle.ts`).
 */
async function start(): Promise<void> {
  // Imported here, so a setting that is not valid (src/env.ts checks them as
  // it loads) is reported below in one message rather than a stack trace.
  const { env } = await import("./env");
  const { createApp } = await import("./app");
  const app = await createApp();
  await app.listen(env.PORT, env.HOST);
  // eslint-disable-next-line no-console -- the one line a person starting the app reads
  console.log(`Listening on ${app.url}`);
  const stop = () => {
    closeApp(app).then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

/** Starts the app, or says why it could not and exits with status 1. */
async function main(): Promise<void> {
  try {
    await start();
  } catch (error) {
    // eslint-disable-next-line no-console -- the logger may not exist yet when start-up fails
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

void main();
