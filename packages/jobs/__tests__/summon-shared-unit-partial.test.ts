import type { SummonFailure } from "../lib/index";
import { afterAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { crossProcessBackends } from "./helpers/backends";
import {
  SHARED_UNIT,
  sharedUnitHarness,
  SLOW_BOOT_BUDGET_MS,
} from "./helpers/sharedUnit";
import { spawningSummoner } from "./helpers/summon";

/**
 * A shared unit that misses one of its group's queues, across real processes
 * (plan summon-multi-queue §7 (B) 4), on every cross-process backend: it
 * registers `partial:<queue>`, counts one failure each time, and the second
 * opens the circuit. With its control, a unit covering every queue.
 *
 * Its own file rather than a part of `summon-shared-unit-xproc.test.ts`: each
 * partial settles only at its attempt's `until`, so the case takes two boot
 * budgets per backend, a budget a loaded machine's boot fits in, and that
 * file was already the longest of the suite. Here it runs beside it.
 */

setDefaultTimeout(240_000);

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  await Promise.allSettled(cleanups.map(async (cleanup) => await cleanup()));
});

const BACKENDS = await crossProcessBackends({ cleanups });

for (const backend of BACKENDS) {
  describe.skipIf(!backend.available)(
    `shared unit missing a queue, across processes: ${backend.name}`,
    () => {
      const { fresh, seed, shared, checkUntil, kills } = sharedUnitHarness(
        backend.config,
        backend.name,
      );

      for (const skip of ["thumbs", ""]) {
        it(
          skip === ""
            ? "a unit covering every queue registers clean, failures 0 (B4's control)"
            : "a unit missing a queue registers partial:<queue>, counts one failure each time, and opens the circuit (B4)",
          async () => {
            const namespace = fresh(`partial-${skip || "none"}`);
            await seed(namespace, { renders: 1, thumbs: 1, previews: 1 });
            const platform = spawningSummoner({
              driver: backend.config,
              worker: SHARED_UNIT,
              // The unit exits once its own queues are idle, as a real one
              // would: while it lives, it counts against maxWorkers.
              env: { SUMMON_TEST_SKIP_QUEUES: skip },
            });
            kills.push(platform.kill);
            const failures: SummonFailure[] = [];
            const { controller, events } = shared(namespace, {
              summoner: platform.summoner,
              bootBudget: SLOW_BOOT_BUDGET_MS,
              circuit: { failures: 2, resetAfter: 120_000 },
              onSummonFailed: (failure) => {
                failures.push(failure);
              },
            });
            // A partial settles at its `until`: the budget, and room for a
            // slow call.
            const settles = SLOW_BOOT_BUDGET_MS + 20_000;
            await checkUntil(
              controller,
              events,
              () => events.some((event) => event.outcome === "registered"),
              settles,
              "the first registration",
            );
            const first = events.find(
              (event) => event.outcome === "registered",
            )!;
            if (skip === "") {
              expect(first.detail).toBeUndefined();
              expect(Object.hasOwn(first, "missing")).toBe(false);
              expect((await controller.status()).failures).toBe(0);
              await controller.close();
              return;
            }
            expect(first.detail).toBe("partial:thumbs");
            // The same queues as a list, beside the detail.
            expect(first.missing).toEqual(["thumbs"]);
            const after = await controller.status();
            expect(after.failures).toBe(1);
            expect(after.last).toMatchObject({
              id: first.id,
              outcome: "registered",
              detail: "partial:thumbs",
            });
            // thumbs still starves, so it summons again — and the second
            // partial opens the circuit (2 failures): then nothing more.
            await checkUntil(
              controller,
              events,
              () =>
                events.filter((event) => event.detail === "partial:thumbs")
                  .length >= 2,
              settles,
              "the second partial registration",
            );
            expect(await controller.check()).toMatchObject({
              action: "skipped",
              reason: "circuit-open",
            });
            expect(platform.calls).toHaveLength(2);
            expect((await controller.status()).failures).toBe(2);
            await Bun.sleep(50);
            // Q4: no hook for a partial unit; the circuit's opening is the alert.
            expect(failures.map((failure) => failure.outcome)).toEqual([
              "circuit-open",
            ]);
            await controller.close();
          },
        );
      }
    },
  );
}
