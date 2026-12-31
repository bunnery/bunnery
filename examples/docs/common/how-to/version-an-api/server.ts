import process from "node:process";
import { BunHttpAdapter } from "@bunnery/common";
import { retired } from "./retired";
import { shared } from "./shared";
import { v1 } from "./v1";
import { v2 } from "./v2";

export const app = new BunHttpAdapter();

if (process.env.V1 === "off") {
  app.use("/v1", retired);
} else {
  // v1's own routes first, so its headers reach the
  // shared ones too.
  app.use("/v1", v1);
  app.use("/v1", shared);
}
app.use("/v2", v2);
app.use("/v2", shared);

if (import.meta.main) {
  await app.listen(3000);
  console.log(`Listening on ${app.url}`);
}
