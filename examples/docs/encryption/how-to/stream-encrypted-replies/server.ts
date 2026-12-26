import { BunHttpAdapter } from "@bunnery/common";
import { encryptedRoute } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });

const app = new BunHttpAdapter();
app.use("/api", encryptedRoute(decryptor));

// The steps of an order, half a second apart.
const steps = ["checked", "paid", "shipped"];

// Lines of JSON, written one at a time.
app.get("/api/order/lines", async (_req, res) => {
  res.type("application/x-ndjson");
  for (const step of steps) {
    res.write(`${JSON.stringify({ step })}\n`);
    await Bun.sleep(500);
  }
  await res.end();
});

// The same steps, as server-sent events.
app.get("/api/order/events", async (_req, res) => {
  const stream = res.sse();
  for (const step of steps) {
    await stream.send({ event: "step", data: step });
    await Bun.sleep(500);
  }
  stream.close();
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
