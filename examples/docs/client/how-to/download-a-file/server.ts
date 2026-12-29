import { BunHttpAdapter } from "@bunnery/common";

export const app = new BunHttpAdapter();

// Stands in for a PDF your app makes.
const invoice = new TextEncoder().encode("%PDF-1.7 invoice 42");

// A file the reader saves: the name is in Content-Disposition.
app.get("/invoices/:id", (req, res) => {
  res.attachment(`invoice ${req.params.id}.pdf`);
  res.type("application/pdf").send(invoice);
});

// A large file, sent in pieces as it is made.
app.get("/exports/photos", (_req, res) => {
  async function* pieces() {
    for (let n = 0; n < 4; n++) {
      await Bun.sleep(5); // the work for one piece
      yield new Uint8Array(256 * 1024);
    }
  }
  res.type("application/octet-stream").send(pieces());
});

if (import.meta.main) {
  await app.listen(3000);
  console.log(`Listening on ${app.url}`);
}
