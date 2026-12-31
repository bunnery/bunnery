import process from "node:process";

/**
 * Starts the app on `PORT` and `HOST`. On Ctrl-C or SIGTERM, Nest's shutdown
 * hooks stop it cleanly: the server first, then each module's
 * `onApplicationShutdown` (the jobs' workers, the cache, the database).
 *
 * The app is imported here rather than at the top, so a setting that is
 * wrong stops the start with one message naming it.
 */
async function start(): Promise<void> {
  const { env } = await import("./env");
  const { createApp } = await import("./app");
  const app = await createApp();
  app.nest.enableShutdownHooks();
  await app.nest.listen(env.PORT, env.HOST);
  // eslint-disable-next-line no-console -- the one line a person starting the app reads
  console.log(`Listening on ${await app.nest.getUrl()}`);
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
