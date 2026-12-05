import { BunHttpAdapter } from "@kingsleyweb/bun-common";

const app = new BunHttpAdapter(0, {
  request: { parseBody: { maxContentLength: "1mb" } },
});

await app.listen(3000);
