import { app } from "./app";

await app.listen(Number(Bun.env.PORT ?? 3000));
console.log(`Listening on ${app.url}`);
