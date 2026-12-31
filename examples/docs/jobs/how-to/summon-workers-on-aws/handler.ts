import process from "node:process";
import { BunJobs, runSummoned, summonedFromArgs } from "@bunnery/jobs";
import { SUMMON_PAYLOAD_KEY } from "@bunnery/jobs/providers/aws";

const local = "postgres://127.0.0.1/app";
const url = process.env.DATABASE_URL ?? local;

// No summon policies here: this runs inside Lambda.
const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url },
});

interface Email {
  to: string;
}
interface Event {
  [SUMMON_PAYLOAD_KEY]?: { argv: string[] };
}
interface Context {
  getRemainingTimeInMillis: () => number;
}

export async function handler(event: Event, ctx: Context) {
  const argv = event[SUMMON_PAYLOAD_KEY]?.argv ?? [];
  const summon = summonedFromArgs(argv);
  const worker = jobs.worker<Email>(
    "emails",
    async (job) => {
      await Bun.sleep(200); // pretend to send it
      console.log(`Sent to ${job.data.to}`);
    },
    { summon },
  );
  const left = ctx.getRemainingTimeInMillis();
  // Returns before Lambda's deadline, nothing left running.
  return await runSummoned(worker, {
    summon,
    mode: "in-invocation",
    deadline: Date.now() + left,
  });
}
