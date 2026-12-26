import { BunHttpAdapter, validate } from "@bunnery/common";
import { createDecryptor, encrypted } from "@bunnery/encryption/server";
import { z } from "zod";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;

// Opens both kinds of message.
const decryptor = createDecryptor({ keys });
// Refuses a message without post-quantum protection.
const required = { keys, requirePostQuantum: true };
const strict = createDecryptor(required);

const Note = z.object({ note: z.string() });
const fields = { note: "note" };
const anyNote = validate({
  body: encrypted(decryptor, Note, { fields }),
});
const pqNote = validate({
  body: encrypted(strict, Note, { fields }),
});

const app = new BunHttpAdapter();
const saved = { saved: true };
app.post("/notes", anyNote, (_req, res) => res.json(saved));
app.post("/strict", pqNote, (_req, res) => res.json(saved));

// How many messages had post-quantum protection.
app.get("/stats", (_req, res) => {
  const [key] = decryptor.stats();
  const opened = key?.opened;
  const postQuantum = key?.postQuantum;
  res.json({ opened, postQuantum });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
