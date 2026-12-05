import { BunHttpAdapter } from "@kingsleyweb/bun-common";

const app = new BunHttpAdapter();

app.get("/hello/:name", (req, res) => {
  res.send(`Hello, ${req.params.name}!`);
});

const response = await app.fetch("/hello/Ada");
console.log(response.status, await response.text());
