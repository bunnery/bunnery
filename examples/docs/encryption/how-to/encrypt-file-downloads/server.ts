import { BunHttpAdapter } from "@bunnery/common";
import { encryptedRoute } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";
import { join } from "node:path";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });

// The file to send, beside this one.
const report = join(import.meta.dir, "report.txt");

const app = new BunHttpAdapter();
app.use("/api", encryptedRoute(decryptor));

// An ordinary download, and the name to save it under.
app.get("/api/reports/42", async (_req, res) => {
  await res.download(report, "blood-test-2027.txt");
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
