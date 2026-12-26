import process from "node:process";
import { BunHttpAdapter } from "@bunnery/common";

const ok = new Response("ok", {
  headers: { "Content-Type": "text/plain" },
});

const app = new BunHttpAdapter(0, {
  server: { routes: { "/health": ok } },
});

let ready = false;

app.use((req, res, next) => {
  res.setHeader("X-Served-By", "router");
  next();
});

app.get("/ready", (req, res) => {
  res.status(ready ? 200 : 503).json({ ready });
});

async function stop() {
  ready = false;
  await app.close();
  process.exit(0);
}

process.on("SIGTERM", () => void stop());

await app.listen(3000);
ready = true;
console.log(`Listening on ${app.url}`);
