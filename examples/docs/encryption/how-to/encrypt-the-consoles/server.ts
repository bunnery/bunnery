import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { jobsUi, jobsUiMountTags } from "@bunnery/ui/jobs";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });

// Some work to look at: a queue with one email waiting.
// publishEvents: the live updates carry what this process publishes.
const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });
await jobs.queue("emails").add("welcome", { to: "ada@example.com" });

// Only you, on this computer, for now.
const fromThisComputer = (req: BunRequest) =>
  ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip);

const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: fromThisComputer,
  // The live updates are a WebSocket: encrypted with the same keys.
  websocket: { encryption: { decryptor } },
});

// The console's own files: the module your page loads, and its styles.
const ui = jobsUi({ api, basePath: "/admin/jobs-console" });
const tags = await jobsUiMountTags(ui);

// Your page's script, built for the browser.
const built = await Bun.build({ entrypoints: ["./admin.ts"], minify: true });
const script = await built.outputs[0].text();

const page = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Admin</title>${tags.html}</head>
<body>
<div id="jobs" data-module="${tags.module.href}"
  data-public-key="${Bun.env.ENCRYPTION_PUBLIC_KEY}"></div>
<script type="module" src="/admin.js"></script>
</body>
</html>`;

const app = new BunHttpAdapter();
// The live updates first: encryptedRoute would refuse their upgrade.
api.websocket!.attach(app);
// Every request to the API must be encrypted.
const replay = { store: memoryReplayStore() };
app.use(api.basePath, encryptedRoute(decryptor, { replay }));
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
app.get("/admin.js", (req, res) => {
  res.setHeader("Content-Type", "text/javascript");
  res.send(script);
});
// Your page, at every path of the console.
app.get("/admin/jobs", (req, res) => res.type("html").send(page));
app.get("/admin/jobs/*", (req, res) => res.type("html").send(page));

await app.listen(3000);
console.log("Open http://localhost:3000/admin/jobs");
