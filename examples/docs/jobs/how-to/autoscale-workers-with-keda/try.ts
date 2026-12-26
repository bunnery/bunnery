import process from "node:process";
import { BunQueue } from "@bunnery/jobs";

const emails = new BunQueue<{ to: string }>("emails", {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});
for (const name of ["ada", "lin", "sam"]) {
  const to = `${name}@example.com`;
  await emails.add("welcome", { to }, { jobId: `welcome-${name}` });
}
await emails.close();

// What KEDA asks, every pollingInterval.
const url = "http://127.0.0.1:3000/scaler/queues/emails/demand";
const authorization = `Bearer ${process.env.SCALER_TOKEN}`;
const answer = await fetch(url, { headers: { authorization } });
const { demand, outstanding } = (await answer.json()) as {
  demand: number;
  outstanding: number;
};
console.log(`demand ${demand}, outstanding ${outstanding}`);

const stranger = await fetch(url);
console.log(`Without the token: ${stranger.status}`);
