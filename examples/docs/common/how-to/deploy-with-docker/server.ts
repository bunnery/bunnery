import process from "node:process";
import { BunHttpAdapter } from "@bunnery/common";

const port = Number(process.env.PORT ?? 3000);
const greeting = process.env.GREETING ?? "Hello";

const app = new BunHttpAdapter();

app.get("/", (req, res) => {
  res.json({ message: `${greeting} from a container` });
});

async function stop() {
  await app.close();
  process.exit(0);
}

process.on("SIGTERM", () => void stop());

await app.listen(port, "0.0.0.0");
console.log(`Listening on ${app.url}`);
