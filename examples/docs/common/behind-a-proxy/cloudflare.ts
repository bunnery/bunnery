import { behindCloudflare, BunHttpAdapter } from "@kingsleyweb/bun-common";

// 0: no time limit on a request. Then the options.
const app = new BunHttpAdapter(0, {
  ...behindCloudflare(),
});

app.get("/whoami", (req, res) => {
  res.send(`You are ${req.ip}`);
});

const port = Number(Bun.env.PORT ?? 3000);
await app.listen(port, "0.0.0.0");
