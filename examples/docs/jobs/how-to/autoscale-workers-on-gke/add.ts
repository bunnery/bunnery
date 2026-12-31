import { BunQueue } from "@bunnery/jobs";

const emails = new BunQueue<{ to: string }>("emails", {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});
for (const name of ["ada", "lin", "sam"]) {
  await emails.add("welcome", { to: `${name}@example.com` });
}
console.log(`Waiting: ${await emails.count("waiting")}`);
await emails.close();
