import { BunHttpAdapter } from "@bunnery/common";

export const app = new BunHttpAdapter();

// One JSON value per line, sent as each order is read.
async function* orders() {
  const loaves = ["rye", "spelt", "sourdough", "brioche"];
  let sent = 0;
  try {
    for (const [index, loaf] of loaves.entries()) {
      await Bun.sleep(10);
      yield `${JSON.stringify({ id: index + 1, loaf })}\n`;
      sent++;
    }
    // A line the client's schema refuses.
    yield `${JSON.stringify({ id: "five", loaf: "bap" })}\n`;
  } finally {
    // Runs as soon as the client stops reading, too.
    if (sent < loaves.length) {
      console.log(`server: client left after ${sent} orders`);
    }
  }
}

app.get("/orders/export", (_req, res) => {
  res.type("application/x-ndjson").send(orders());
});

if (import.meta.main) {
  await app.listen(3000);
  console.log(`Listening on ${app.url}`);
}
