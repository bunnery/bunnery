import process from "node:process";
import { BunJobs } from "@bunnery/jobs";
import { sshSystemdRun } from "@bunnery/jobs/providers/ssh";

const local = "postgres://127.0.0.1/app";
const url = process.env.DATABASE_URL ?? local;

// The host keys, as ssh-keyscan prints them after the name.
const hostKey1 = process.env.WORKER_1_HOST_KEY ?? "";
const hostKey2 = process.env.WORKER_2_HOST_KEY ?? "";

// One systemd unit per summon, on one of your hosts.
const ssh = sshSystemdRun({
  hosts: [
    { host: "203.0.113.10", hostKey: hostKey1 },
    { host: "203.0.113.11", hostKey: hostKey2 },
  ],
  user: "jobs",
  identityFile: "/run/secrets/bun-jobs-ed25519",
  bun: "/home/jobs/.bun/bin/bun",
  entry: "/srv/app/worker.ts",
  forcedCommand: true, // the key runs bun-jobs-summon only
});

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url },
  summon: {
    emails: {
      summoner: ssh,
      maxWorkers: 2,
      maxLifetime: 3_600_000, // systemd stops it after
      budget: { perHour: 30, perDay: 300 },
    },
  },
});

jobs.summonController("emails").on("summon", (event) => {
  console.log(`Summon: ${event.outcome}`);
});

const emails = jobs.queue("emails");
await emails.add("welcome", { to: "ada@example.com" });
console.log("Added a job");
