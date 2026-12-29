import { summonStaticArgs } from "@bunnery/jobs";
import { jobs } from "./pool-policy";

// The arguments the pool is deployed with, comma-separated
// for gcloud's --args.
console.log(summonStaticArgs(jobs, "media").join(","));
await jobs.close();
