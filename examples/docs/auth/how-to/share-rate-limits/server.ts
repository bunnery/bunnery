import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { auth } from "./auth";

// The port comes from the command: bun server.ts 3000
const port = Number(Bun.argv[2]);

const app = new BunHttpAdapter();
mountAuth(app, auth);

await app.listen(port);
console.log(`Listening on http://localhost:${port}/`);
