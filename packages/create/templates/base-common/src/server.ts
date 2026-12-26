import process from "node:process";
import { createApp } from "./app";
import { env } from "./env";

/** Starts the app on `PORT` and `HOST`, and stops it cleanly on Ctrl-C or SIGTERM. */
async function start(): Promise<void> {
  const app = await createApp();
  await app.listen(env.PORT, env.HOST);
  // eslint-disable-next-line no-console -- the one line a person starting the app reads
  console.log(`Listening on ${app.url}`);
  const stop = () => {
    app.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

start().catch((error: unknown) => {
  // eslint-disable-next-line no-console -- the logger may not exist yet when start-up fails
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
