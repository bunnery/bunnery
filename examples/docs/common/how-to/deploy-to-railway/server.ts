import process from "node:process";
import { BunHttpAdapter, behindRailway } from "@bunnery/common";

const port = Number(process.env.PORT ?? 3000);
const ok = new Response("ok");

const app = new BunHttpAdapter(0, {
  ...behindRailway(),
  closeDrainTimeout: 10_000,
  server: { routes: { "/health": ok } },
});

app.get("/", (req, res) => {
  res.json({ visitor: req.ip });
});

async function stop() {
  await app.close();
  process.exit(0);
}

process.on("SIGTERM", () => void stop());

await app.listen(port, "0.0.0.0");
console.log(`Listening on ${app.url}`);
