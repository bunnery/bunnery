import { BunHttpAdapter } from "@kingsleyweb/bun-common";

const app = new BunHttpAdapter();

app.get("/whoami", (req, res) => {
  res.send(`You are ${req.ip}`);
});

// A request passed on by a proxy on this computer.
const response = await app.fetch("/whoami", {
  remoteAddress: "127.0.0.1",
  headers: { "X-Forwarded-For": "203.0.113.7" },
});
console.log(await response.text());
