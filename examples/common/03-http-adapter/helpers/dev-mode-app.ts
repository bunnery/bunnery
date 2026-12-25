/**
 * An app for `development-mode.ts`: it listens, prints whether `Bun.serve`
 * is in development mode, and closes. `DEV_OPTION` (`"true"` or `"false"`)
 * passes `server: { development }`; unset, the adapter decides. A helper, not
 * an example: `run-all.ts` skips this folder.
 */
import process from "node:process";
import { BunHttpAdapter } from "@bunnery/common";

const option = process.env.DEV_OPTION;
const app = new BunHttpAdapter(0, {
  logger: () => {},
  ...(option === undefined
    ? {}
    : { server: { development: option === "true" } }),
});
await app.listen(0, "127.0.0.1");
console.log(`development=${String(app.server?.development)}`);
await app.close();
