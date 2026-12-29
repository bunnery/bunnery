/**
 * The TypeScript executor as a process, following the executors' contract
 * as the references in other languages do: configured by `EXECUTOR_*`
 * variables, its handlers `echo`, `progress`, `fail`, `fatal` and `slow`,
 * one `{"listening"}` line and one `{"ran"}` line per job start on stdout,
 * and a drain on SIGTERM. For the conformance kit's process tier.
 *
 * `CONTRACT_MUTANT` breaks it on purpose, for the kit's negative controls:
 * `exit-on-sigterm` exits at once instead of draining, and
 * `sign-with-last-key` signs with the last key of the rotation list, and
 * `ignore-max-concurrency` takes no notice of `EXECUTOR_MAX_CONCURRENCY`.
 */
import process from "node:process";
import { createRemoteExecutor } from "../../../lib/remote/index";
import { serveHttp } from "../../../lib/remote/serve/index";
import { contractHandlers } from "../../helpers/contractHandlers";

/** A whole-number setting, or `fallback`. */
function setting(name: string, fallback: number): number {
  const value = process.env[name];
  return value === undefined ? fallback : Number(value);
}

/** Prints one JSON line for the kit. */
function line(value: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

const mutant = process.env.CONTRACT_MUTANT;
const listed = (process.env.EXECUTOR_SECRET ?? "").split(",").filter(Boolean);
const secrets = mutant === "sign-with-last-key" ? listed.reverse() : listed;
const executor = createRemoteExecutor({
  secret: secrets.length === 1 ? secrets[0] : secrets,
  name: process.env.EXECUTOR_NAME ?? "contract",
  heartbeatMs: setting("EXECUTOR_HEARTBEAT_MS", 5_000),
  maxConcurrency:
    mutant === "ignore-max-concurrency"
      ? 64
      : setting("EXECUTOR_MAX_CONCURRENCY", 64),
  maxBatch: setting("EXECUTOR_MAX_BATCH", 4),
  handlers: contractHandlers((name, job) =>
    line({ ran: name, job: job.id, attempt: job.attemptsMade, at: Date.now() }),
  ),
});
const server = serveHttp(executor, {
  hostname: "127.0.0.1",
  port: 0,
  path: "/jobs",
});
line({ listening: `${server.url}`, pid: process.pid });

process.on("SIGTERM", () => {
  if (mutant === "exit-on-sigterm") {
    process.exit(0);
  }
  void (async () => {
    await executor.drain({
      graceMs: setting("EXECUTOR_DRAIN_GRACE_MS", 30_000),
    });
    await server.stop();
    process.exit(0);
  })();
});
