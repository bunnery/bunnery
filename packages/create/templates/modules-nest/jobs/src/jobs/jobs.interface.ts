import type { Welcome, Welcomed } from "./jobs.dto";
import { BunQueue } from "@bunnery/jobs";
import { QueueToken } from "@bunnery/nest/jobs";

/**
 * The `jobs` queue, as a type and the token it is injected by: the data
 * each job takes, what it answers, and the names it may have, so
 * `add("sendWelcome", data)` is checked where the queue is used.
 */
@QueueToken("jobs")
export abstract class WelcomeQueue extends BunQueue<
  Welcome,
  Welcomed,
  "sendWelcome"
> {}
