import type { JobsDriver } from "../lib/index";
import { join } from "node:path";
import { noopLogger } from "@bunnery/common";
import { afterAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { BunQueue, createDriver } from "../lib/index";
import {
  chargeGroup,
  readGroup,
  resolveSummonGroup,
} from "../lib/summon/group";
import { crossProcessBackends } from "./helpers/backends";
import { withinOneHour } from "./helpers/budgetWindow";
import { makeTmpDir, testNamespace } from "./helpers";
import { runBun, spawnBun } from "./helpers/spawnBun";

/**
 * A summon group's refusal is believed once nothing of this queue's is in
 * flight (review of #314, the examples' finding): a fresh controller, in a
 * process of its own, checking a queue whose group another process spent a
 * second earlier — that charge's claim landed and its attempt settled — is
 * refused with `budget` and tells `budget-exhausted` once. It used to answer
 * `contended` for five seconds after any charge of the same queue, taking a
 * settled charge for a replica's still being claimed.
 *
 * The control: a charge of the same queue made against the very marker
 * version the check reads, whose claim has not landed, is still a replica's
 * attempt in flight — answered `contended`, with no alert (A2).
 *
 * Every backend a summon controller runs on (the memory driver refuses one).
 */

setDefaultTimeout(120_000);

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  await Promise.allSettled(cleanups.map(async (cleanup) => await cleanup()));
});

const MEMBER = join(
  import.meta.dir,
  "fixtures",
  "processes",
  "summon-group-member.ts",
);
const BACKENDS = await crossProcessBackends({ cleanups });

/**
 * How much of the UTC hour each case needs, from its first charge to its
 * last read: two member processes and a second between them, with room for
 * a loaded machine. A case whose charge and check fall in two hours sees a
 * limit of 1 allow both (a summon, not the refusal it checks for), so one
 * that would begin too near the hour's end waits for the next.
 */
const CASE_SPAN_MS = 60_000;

/** One line the member process printed. */
interface MemberLine {
  alert?: string;
  action?: string;
  reason?: string | null;
  outcome?: string | null;
  ms?: number;
}

/**
 * One check of `queue` in group `media`, in a process of its own. With
 * `before`, the process is started and up first, then `before` runs, then it
 * checks: a process takes seconds to start on a busy machine, and a charge
 * made before that would be older than a charge in flight can be when the
 * check reads it.
 */
async function member(
  backend: { config: unknown },
  namespace: string,
  queue: string,
  before?: () => Promise<void>,
): Promise<{ check: MemberLine | undefined; alerts: string[] }> {
  const env = {
    SUMMON_TEST_DRIVER: JSON.stringify(backend.config),
    SUMMON_TEST_NAMESPACE: namespace,
    SUMMON_TEST_QUEUE: queue,
    SUMMON_TEST_PER_HOUR: "1",
  };
  let run: { lines: MemberLine[]; exitCode: number; stderr: string };
  if (before === undefined) {
    run = await runBun<MemberLine>(MEMBER, env);
  } else {
    const tmp = await makeTmpDir("summon-group-go");
    cleanups.push(tmp.cleanup);
    const go = join(tmp.path, "go");
    const spawned = spawnBun(MEMBER, { ...env, SUMMON_TEST_GO_FILE: go });
    // Up before the charge; if it never gets there, its exit says why.
    const up = await spawned.printed('"ready"');
    if (!up) {
      throw new Error(
        `the member exited before it was ready: ${await spawned.errors}`,
      );
    }
    await before();
    await Bun.write(go, "");
    const [stdout, stderr, exitCode] = await Promise.all([
      spawned.output,
      spawned.errors,
      spawned.exited,
    ]);
    const lines = stdout
      .split("\n")
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line) as MemberLine);
    run = { lines, exitCode, stderr };
  }
  expect(run.exitCode, run.stderr).toBe(0);
  return {
    check: run.lines.find((line) => line.action !== undefined),
    alerts: run.lines.flatMap((line) =>
      line.alert === undefined ? [] : [line.alert],
    ),
  };
}

/** A connected driver and a namespace with one job waiting on `queue`. */
async function setUp(
  backend: { config: unknown },
  name: string,
  queue: string,
): Promise<{ driver: JobsDriver; namespace: string }> {
  const driver = createDriver(backend.config as never);
  await driver.connect();
  const namespace = testNamespace(name);
  cleanups.push(async () => {
    await driver.purge(namespace).catch(() => {});
    await driver.close();
  });
  const one = new BunQueue(queue, { namespace, driver, logger: noopLogger });
  await one.add("a", {});
  await one.close();
  return { driver, namespace };
}

for (const backend of BACKENDS) {
  describe.skipIf(!backend.available)(
    `summon group, a settled charge: ${backend.name}`,
    () => {
      it("a fresh controller in another process believes a group spent by a charge that settled a second ago", async () => {
        const { driver, namespace } = await setUp(
          backend,
          `group-settled-${backend.name}`,
          "remote-builds",
        );
        await withinOneHour(CASE_SPAN_MS);
        const first = await member(backend, namespace, "remote-builds");
        expect([first.check?.action, first.check?.outcome]).toEqual([
          "summoned",
          "unavailable",
        ]);
        await Bun.sleep(1_000);
        const second = await member(backend, namespace, "remote-builds");
        expect({
          action: second.check?.action,
          reason: second.check?.reason,
          exhausted: second.alerts.filter((one) => one === "budget-exhausted")
            .length,
        }).toEqual({ action: "skipped", reason: "budget", exhausted: 1 });
        const { entry } = await readGroup(
          driver,
          namespace,
          "media",
          Date.now(),
        );
        expect(entry.budget.hour).toBe(1);
      });

      it("control: a charge against the marker version the check reads, its claim not landed, is still in flight", async () => {
        const { driver, namespace } = await setUp(
          backend,
          `group-in-flight-${backend.name}`,
          "remote-builds",
        );
        await withinOneHour(CASE_SPAN_MS);
        // A replica's charge for this queue, made against the marker the
        // check will read (none yet), whose claim has not landed. Made once
        // the checking process is up: a charge in flight counts as one for
        // a few seconds, and starting a process took longer than that in a
        // loaded run.
        const check = await member(
          backend,
          namespace,
          "remote-builds",
          async () => {
            const charge = await chargeGroup(
              driver,
              namespace,
              resolveSummonGroup({
                name: "media",
                budget: { perHour: 1, perDay: 10 },
              })!,
              { queue: "remote-builds", against: null },
            );
            expect(charge.outcome).toBe("charged");
          },
        );
        expect({
          action: check.check?.action,
          reason: check.check?.reason,
          alerts: check.alerts,
        }).toEqual({ action: "skipped", reason: "contended", alerts: [] });
      });
    },
  );
}
