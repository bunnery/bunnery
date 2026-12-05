import { BunHttpAdapter } from "@kingsleyweb/bun-common";

const app = new BunHttpAdapter();

app.post("/users/:name", (req, res) => {
  res.json({
    ip: req.ip,
    method: req.method,
    path: req.path,
    params: req.params,
    query: req.query,
    body: req.body,
    language: req.get("accept-language"),
    cookies: req.cookies,
  });
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
