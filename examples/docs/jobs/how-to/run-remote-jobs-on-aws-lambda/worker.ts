import process from "node:process";
import { BunJobs } from "@bunnery/jobs";
import { lambdaExecute } from "@bunnery/jobs/providers/aws";

const secret =
  process.env.BUN_JOBS_SECRET ?? "replace-me-with-32-random-characters";
// The function to invoke: its region and its name.
const fn = {
  region: "eu-west-1",
  functionName: "greetings",
};

// Unset, the worker calls AWS with the usual credentials.
const endpoint = process.env.LAMBDA_ENDPOINT;
const standIn = {
  endpoint,
  credentials: {
    accessKeyId: "local-stand-in",
    secretAccessKey: "local-stand-in",
  },
};
const provider = lambdaExecute(
  endpoint === undefined ? fn : { ...fn, ...standIn },
);

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});
const greetings = jobs.queue("greetings");
const worker = jobs.remoteWorker("greetings", {
  provider,
  secret,
});

const results: string[] = [];
const done = Promise.withResolvers<void>();
worker.on("completed", (_job, result) => {
  results.push(String(result));
  if (results.length === 2) done.resolve();
});

for (const name of ["Ada", "Grace"]) {
  await greetings.add("greet", { name });
}
void worker.run();
await done.promise;
console.log(results.sort().join("\n"));
console.log(`binding: ${worker.target.remote?.binding}`);
await worker.close();
await jobs.close();
