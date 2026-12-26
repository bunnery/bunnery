import { BunHttpAdapter, validate } from "@bunnery/common";
import { createDecryptor, DecryptionError } from "@bunnery/encryption/server";
import { z } from "zod";

const store = "http://localhost:4000/private-keys";

// Called on the first message, and again for a key id
// it does not know, at most once every 10 seconds.
const loadKeys = async () => {
  const response = await fetch(store);
  if (!response.ok) throw new Error("The store failed");
  return response.text();
};
const decryptor = createDecryptor({ keys: loadKeys });

const Note = z.object({ note: z.string() });
const checkNote = validate({ body: Note });
const opts = { purpose: "note" };

const app = new BunHttpAdapter();
app.post("/notes", checkNote, async (req, res) => {
  try {
    const { note } = req.body;
    res.json({ note: await decryptor.decrypt(note, opts) });
  } catch (error) {
    if (!(error instanceof DecryptionError)) throw error;
    res.status(400).json({ code: error.code });
  }
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
