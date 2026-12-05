import { BunHttpAdapter } from "@kingsleyweb/bun-common";

const app = new BunHttpAdapter();
app.set("trust proxy", "loopback");

app.get("/whoami", (req, res) => {
  res.send(`You are ${req.ip}`);
});

// A request passed on by a proxy on this computer.
const proxied = await app.fetch("/whoami", {
  remoteAddress: "127.0.0.1",
  headers: { "X-Forwarded-For": "203.0.113.7" },
});
console.log(await proxied.text());

// A visitor who skips the proxy and fakes the header.
const faked = await app.fetch("/whoami", {
  remoteAddress: "198.51.100.9",
  headers: { "X-Forwarded-For": "1.2.3.4" },
});
console.log(await faked.text());
