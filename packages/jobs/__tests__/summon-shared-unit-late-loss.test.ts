import { afterAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { crossProcessBackends } from "./helpers/backends";
import {
  SHARED_UNIT,
  sharedUnitHarness,
  SLOW_BOOT_BUDGET_MS,
} from "./helpers/sharedUnit";
import { spawningSummoner } from "./helpers/summon";

/**
 * A shared unit that closed one queue's worker cleanly and then died, across
 * real processes (plan summon-multi-queue §7 (B) 7): still one late loss,
 * `died`, since the watch merges the attempt's claims across every queue.
 *
 * Its own file rather than a part of `summon-shared-unit-xproc.test.ts`: no
 * holder is declared dead before the attempt's `until`, so each case takes a
 * boot budget a loaded machine's boot fits in, and that file was already the
 * longest of the suite. Here it runs beside it.
 */

setDefaultTimeout(240_000);

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  await Promise.allSettled(cleanups.map(async (cleanup) => await cleanup()));
});

const BACKENDS = await crossProcessBackends({ cleanups });
/** The backends a death after one queue's clean close is checked on: one of each kind. */
const CLOSE_BACKENDS = new Set(["file", "sqlite", "postgres", "redis"]);

for (const backend of BACKENDS.filter((one) => CLOSE_BACKENDS.has(one.name))) {
  describe.skipIf(!backend.available)(
    `shared unit that died after a clean close, across processes: ${backend.name}`,
    () => {
      const { fresh, seed, shared, checkUntil, kills } = sharedUnitHarness(
        backend.config,
        backend.name,
      );

      // The watch merges the attempt's claims across every queue: a unit
      // whose worker on ONE queue closed cleanly and that then died is still
      // one death. The renders case is the sharp one — the first queue's
      // claim reads clean, so a watch reading only that claim misses the
      // death; the previews case is its control. On one backend of each
      // kind, not all seven: the merge is the controller's, not the driver's.
      for (const closeQueue of ["renders", "previews"]) {
        it(`a unit that closed its ${closeQueue} worker cleanly and then died is one late lost (died)`, async () => {
          const namespace = fresh(`close-${closeQueue}`);
          await seed(namespace, { thumbs: 1 });
          const platform = spawningSummoner({
            driver: backend.config,
            worker: SHARED_UNIT,
            env: {
              SUMMON_TEST_KILL_AFTER_FIRST: "1500",
              SUMMON_TEST_CLOSE_QUEUE: closeQueue,
            },
          });
          kills.push(platform.kill);
          const { controller, events } = shared(namespace, {
            summoner: platform.summoner,
            bootBudget: SLOW_BOOT_BUDGET_MS,
            cooldown: 600_000,
            circuit: { failures: 10 },
          });
          await checkUntil(
            controller,
            events,
            () => events.some((event) => event.outcome === "registered"),
            SLOW_BOOT_BUDGET_MS + 20_000,
            "the registration",
          );
          const registered = events.find(
            (event) => event.outcome === "registered",
          )!;
          // Every queue covered: a full registration, not a partial one.
          expect(registered.detail).toBeUndefined();
          await checkUntil(
            controller,
            events,
            () => events.some((event) => event.outcome === "lost"),
            SLOW_BOOT_BUDGET_MS + 40_000,
            "the late loss",
          );
          for (let index = 0; index < 5; index++) {
            await controller.check();
            await Bun.sleep(50);
          }
          expect(events.filter((event) => event.outcome === "lost")).toEqual([
            expect.objectContaining({
              id: registered.id,
              outcome: "lost",
              detail: "died",
            }),
          ]);
          expect((await controller.status()).failures).toBe(1);
          expect(platform.calls).toHaveLength(1);
          await controller.close();
        });
      }
    },
  );
}
