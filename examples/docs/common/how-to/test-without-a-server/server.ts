import { createApp } from "./app";

const app = createApp();
await app.listen(3000);
console.log(`Listening on ${app.url}`);
