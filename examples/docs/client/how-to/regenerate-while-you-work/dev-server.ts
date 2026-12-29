import { devTypes } from "@bunnery/common/lib/docs";
import { app } from "./app";

// Serves the API's documents to `bun-client`, and tells it
// when a route changes. Off in production.
const development = Bun.env.NODE_ENV !== "production";
app.use(devTypes(app, { enabled: development }));

await app.listen(3000);
console.log(`Listening on ${app.url}`);
