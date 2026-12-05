import { BunHttpAdapter, skipThrottle } from "@kingsleyweb/bun-common";

// 0: no time limit on a request. Then the options.
const app = new BunHttpAdapter(0, {
  throttle: { limit: 600, window: "1m" },
});

app.get("/", (req, res) => {
  res.send("Home");
});

// Health checks are never limited.
app.get("/health", skipThrottle(), (req, res) => {
  res.send("OK");
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
