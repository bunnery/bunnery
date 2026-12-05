import { BunHttpAdapter, throttle } from "@kingsleyweb/bun-common";

const app = new BunHttpAdapter();

const loginLimit = throttle({ limit: 3, window: "1m" });

app.post("/login", loginLimit, (req, res) => {
  res.send("Welcome!");
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
