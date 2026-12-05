import { mountAuth } from "@kingsleyweb/bun-auth";
import { BunHttpAdapter } from "@kingsleyweb/bun-common";
import { auth } from "./auth";

// The port comes from the command: bun server.ts 3000
const port = Number(Bun.argv[2]);

const app = new BunHttpAdapter();
mountAuth(app, auth);

await app.listen(port);
console.log(`Listening on http://localhost:${port}/`);
