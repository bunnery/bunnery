import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";
// HTTP_VERSION=3 sends every request over HTTP/3.
const httpVersion = process.env.HTTP_VERSION === "3" ? "3" : "2";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});
const media = jobs.queue("media");

const worker = jobs.remoteWorker("media", {
  url: "https://127.0.0.1:4000/",
  secret,
  httpVersion,
  // Trust the test certificate; leave it out for a public one.
  tls: { ca: await Bun.file("cert.pem").text() },
});

const results: string[] = [];
const done = Promise.withResolvers<void>();
worker.on("completed", (_job, result) => {
  results.push(String(result));
  if (results.length === 3) done.resolve();
});

for (const file of ["a.jpg", "b.jpg", "c.jpg"]) {
  await media.add("resize", { file });
}
void worker.run();
await done.promise;
console.log(results.sort().join("\n"));

console.log(`HTTP/${httpVersion}, ${worker.target.remote?.binding}`);
await worker.close();
await jobs.close();
