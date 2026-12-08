/**
 * A one-file app that starts its server when imported, as a first app
 * usually does: `bun-client generate --module` must still exit once it has
 * written the file (#1044). Its router is the export; `listen()` runs at load.
 */
import { BunHttpAdapter } from "@kingsleyweb/bun-common";

export const app = new BunHttpAdapter();
app.get("/hello", (_req, res) => {
  res.json({ hello: "world" });
});

await app.listen(0);
// A timer too, which on its own would also keep the process alive.
setInterval(() => {}, 60_000);
