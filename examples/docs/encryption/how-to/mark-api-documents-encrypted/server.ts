import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { docsUi } from "@bunnery/ui/docs";

const decryptor = createDecryptor({ keys: Bun.env.ENCRYPTION_PRIVATE_KEYS! });

// Some work to look at: a queue with one email waiting.
const jobs = new BunJobs({ namespace: "my-app" });
await jobs.queue("emails").add("welcome", { to: "ada@example.com" });

// Only you, on this computer, for now.
const fromThisComputer = (req: BunRequest) =>
  ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip);

const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: fromThisComputer,
  // No live updates in this guide.
  websocket: false,
  // The encryptedRoute below covers every operation: say so in the document.
  encrypted: true,
});

// A docs viewer that reads the API's own document, and encrypts with the
// public key the operations that document marks.
const docs = docsUi({
  document: "/admin/jobs-api/openapi.json",
  basePath: "/admin/api-docs",
  encryption: { publicKeys: Bun.env.ENCRYPTION_PUBLIC_KEY! },
});

const app = new BunHttpAdapter();
// Every request to the API must be encrypted.
const replay = { store: memoryReplayStore() };
app.use(api.basePath, encryptedRoute(decryptor, { replay }));
app.use(api.basePath, api.router);
app.use(docs.basePath, docs.router);

await app.listen(3000);
console.log("Open http://localhost:3000/admin/api-docs");
