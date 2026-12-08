import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { auth } from "./auth";

const app = new BunHttpAdapter();
mountAuth(app, auth);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
