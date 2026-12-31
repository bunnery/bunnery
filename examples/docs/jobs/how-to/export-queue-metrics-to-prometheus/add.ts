import { BunQueue } from "@bunnery/jobs";

// Your app adds jobs as usual; three wait for a worker here.
const emails = new BunQueue<{ to: string }>("emails", {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});
for (const name of ["ada", "lin", "sam"]) {
  const to = `${name}@example.com`;
  await emails.add("welcome", { to }, { jobId: `welcome-${name}` });
}
console.log(`Waiting: ${await emails.count("waiting")}`);
await emails.close();
