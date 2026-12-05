import { bunSqlAdapter } from "@kingsleyweb/bun-auth/sql";
import { createApp } from "./app";
import { makeAuth } from "./auth";

const database = bunSqlAdapter({
  url: "sqlite://auth.sqlite",
  syncSchema: true,
});
const app = createApp(makeAuth(database));

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
