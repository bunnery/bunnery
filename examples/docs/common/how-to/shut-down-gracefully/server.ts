import process from "node:process";
import { BunHttpAdapter } from "@bunnery/common";

const app = new BunHttpAdapter(0, {
  closeDrainTimeout: 10_000,
});

app.get("/report", async (req, res) => {
  await Bun.sleep(1000);
  res.json({ rows: 3 });
});

let stopping = false;

async function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal}: finishing what is in progress`);
  await app.close();
  console.log("Stopped");
  process.exit(0);
}

process.on("SIGTERM", () => void stop("SIGTERM"));
process.on("SIGINT", () => void stop("SIGINT"));

await app.listen(3000);
console.log(`Listening on ${app.url}`);
