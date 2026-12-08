import { devTypes } from "@kingsleyweb/bun-common/lib/docs";
import { app } from "./app";

// Serves the API's documents to the watcher, in development only.
app.use(devTypes(app, { enabled: Bun.env.NODE_ENV !== "production" }));

await app.listen(3000);
console.log(`Listening on ${app.url}`);
