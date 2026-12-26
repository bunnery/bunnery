import process from "node:process";
import { devTypes } from "@bunnery/common/lib/docs";
import { app } from "./app";

// Serves the API's documents to the watcher, in development only.
app.use(devTypes(app, { enabled: Bun.env.NODE_ENV !== "production" }));

// bun --watch sends SIGTERM before each restart: close
// the server and exit, and Bun starts it again.
process.on("SIGTERM", () => {
  void app.close().then(() => process.exit(0));
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
