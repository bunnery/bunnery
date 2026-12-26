import type { DeadLetter } from "@bunnery/jobs";
import { BunQueue } from "@bunnery/jobs";

export const options = {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
} as const;

export interface Charge {
  amount: number;
  card: string;
}
export const payments = new BunQueue<Charge>("payments", options);

// Every job that dies is copied here.
export const deadQueue = "payments-dead";
export const letters = new BunQueue<DeadLetter>(deadQueue, options);
