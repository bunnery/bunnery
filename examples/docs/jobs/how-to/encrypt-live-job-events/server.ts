import { BunHttpAdapter } from "@bunnery/common";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { BunJobs, createJobsApi } from "@bunnery/jobs";

// Keys made for this try; an app keeps its private keys in a secret.
const keys = generateEncryptionKeys({ id: "try" });
await Bun.write("public-key.txt", keys.publicKey);

const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });
const worker = jobs.worker("emails", async () => {
  throw new Error("The mail server refused the message");
});
void worker.run();
setInterval(() => void jobs.queue("emails").add("welcome", {}), 1000);

const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs",
  authorize: (req) => req.getHeader("authorization") === "Bearer let-me-in",
  websocket: {
    encryption: { decryptor: createDecryptor({ keys: keys.privateKey }) },
  },
});

const app = new BunHttpAdapter();
api.websocket!.attach(app);
app.use(api.basePath, api.router);
await app.listen(4000);
console.log("Listening on http://localhost:4000/admin/jobs");
