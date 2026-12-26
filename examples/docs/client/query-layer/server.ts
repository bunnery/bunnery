import { app } from "./app";

await app.listen(3000);
console.log(`Listening on ${app.url}`);
