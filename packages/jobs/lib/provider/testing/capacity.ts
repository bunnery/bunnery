import type { SummonControllerOptions } from "../../summon/types";
import type { SummonFacet } from "../define";
import type { KitRun } from "./run";
import { createDriver } from "../../drivers/index";
import { BunQueue } from "../../queue/BunQueue";
import { SummonController } from "../../summon/controller";
import { summonFacetAt } from "../configure";
import { withFetchProbe } from "../context";
import { negotiate } from "../version";
import { backend, deployed } from "./handoff";
import { fakeOf, kitLifetime, randomHex } from "./run";

/**
 * The summon kit's at-capacity checks: what a provider answers at the
 * platform's own ceiling (`FakePlatform.limits.maxUnits`). Under an older
 * summon minor it must never answer `at-capacity`, which a controller of that
 * minor does not know; under `0.3` a real controller must take the answer at
 * no cost (no budget, no failure, no backoff, no circuit) and wait until
 * `capacityUntil`. Internal.
 */

/** The check ids, in report order. */
export const CAPACITY_IDS = [
  "summon.capacity.version-gate",
  "summon.capacity.no-cost",
] as const;

/** The summon minor that added `at-capacity`. */
const AT_CAPACITY_FROM = 3;

/** The older summon version the gate check configures the provider at. */
const OLDER_SUMMON = "0.2";

/** The cooldown the controller runs with: the wait an at-capacity answer without `retryAfterMs` takes. */
const COOLDOWN_MS = 60_000;

/** The minor of a negotiated `"0.N"` summon version, or `undefined`. */
function summonMinor(version: string | undefined): number | undefined {
  const match = version === undefined ? null : /^0\.(\d+)$/.exec(version);
  return match === null ? undefined : Number(match[1]);
}

/** The summon version the host negotiated for the provider, or `undefined`. */
function negotiatedSummon(run: KitRun): string | undefined {
  try {
    return negotiate(run.identity.apiVersion).summon;
  } catch {
    return undefined;
  }
}

/**
 * Puts the fake at its ceiling for a launch provider and a lookup pool:
 * starts units until `maxUnits` are live, so the next start is one too many.
 * Another scale provider is asked for one more than the ceiling instead, and
 * needs nothing started.
 */
function fill(run: KitRun, maxUnits: number): void {
  if (run.capabilities.style !== "launch" && !sizesItself(run)) {
    return;
  }
  const { internals } = fakeOf(run);
  while (internals.liveCount() < maxUnits) {
    internals.state.start({ argv: [], env: {} });
  }
}

/** Stops every unit still live on the fake, and drops queued faults. */
function empty(run: KitRun): void {
  const { internals } = fakeOf(run);
  internals.clearFaults();
  for (const unit of internals.state.units) {
    if (unit.state !== "exited") {
      internals.state.stop(unit.handle);
    }
  }
}

/**
 * Whether the provider sizes the platform from its own count (a lookup
 * pool raises it by `count`), so the kit fills the fake to its ceiling as
 * for a launch provider, rather than asking for a target past it.
 */
function sizesItself(run: KitRun): boolean {
  return run.capabilities.passes === "lookup";
}

/** The request that goes one past the ceiling: one more unit, or a scale target of `maxUnits + 1`. */
function overTheCeiling(run: KitRun, maxUnits: number) {
  return run.capabilities.style === "launch" || sizesItself(run)
    ? run.request({ count: 1 })
    : run.request({ count: maxUnits + 1, target: maxUnits + 1 });
}

/**
 * Runs the at-capacity group.
 *
 * @param maxUnits The fake's `limits.maxUnits`; both checks are skipped without it.
 */
export async function capacityChecks(
  run: KitRun,
  maxUnits: number | undefined,
): Promise<void> {
  if (maxUnits === undefined) {
    for (const id of CAPACITY_IDS) {
      run.set(
        id,
        "skip",
        "skipped: the fake declares no limits.maxUnits, the platform's ceiling",
      );
    }
    return;
  }
  const negotiated = negotiatedSummon(run);
  const minor = summonMinor(negotiated);
  if (run.wanted(CAPACITY_IDS[0])) {
    await versionGate(run, maxUnits, minor);
  }
  if (run.wanted(CAPACITY_IDS[1])) {
    if (minor === undefined || minor < AT_CAPACITY_FROM) {
      run.set(
        CAPACITY_IDS[1],
        "skip",
        `skipped: the provider negotiated summon ${negotiated ?? "none"}, and at-capacity is a summon 0.${AT_CAPACITY_FROM} answer`,
      );
    } else {
      await noCost(run, maxUnits);
    }
  }
}

/** `summon.capacity.version-gate`: under summon 0.2 the ceiling is never answered `at-capacity`. */
async function versionGate(
  run: KitRun,
  maxUnits: number,
  minor: number | undefined,
): Promise<void> {
  const id = CAPACITY_IDS[0];
  let facet: SummonFacet | undefined;
  let at = OLDER_SUMMON;
  if (minor !== undefined && minor < AT_CAPACITY_FROM) {
    // The provider is at an older minor already: its own facet is the one.
    facet = run.facet;
    at = `0.${minor}`;
  } else {
    try {
      facet = summonFacetAt(run.summoner, {
        ...negotiate(run.identity.apiVersion),
        summon: OLDER_SUMMON,
      });
    } catch (error) {
      run.set(
        id,
        "fail",
        `configuring the provider at summon ${OLDER_SUMMON} threw ${run.explain(error)}`,
      );
      return;
    }
    if (facet === undefined) {
      run.set(
        id,
        "skip",
        `skipped: the kit cannot configure this summoner at summon ${OLDER_SUMMON}: pass the provider from defineComputeProvider and its config`,
      );
      return;
    }
  }
  const older = facet;
  try {
    fill(run, maxUnits);
    const outcome = await run.call(
      async (context) =>
        await older.summon(overTheCeiling(run, maxUnits), context),
    );
    const answered =
      outcome.ok &&
      typeof outcome.value === "object" &&
      outcome.value !== null &&
      outcome.value.status === "at-capacity";
    run.set(
      id,
      answered ? "fail" : "pass",
      answered
        ? `configured at summon ${at}, the provider answered at-capacity at the platform's ceiling of ${maxUnits}: a controller of that version does not know the answer. Read the setup context's api.summon, and below 0.${AT_CAPACITY_FROM} throw a throttled ProviderError instead`
        : undefined,
    );
  } finally {
    empty(run);
  }
}

/** `summon.capacity.no-cost`: a real controller takes an at-capacity answer at no cost, and waits. */
async function noCost(run: KitRun, maxUnits: number): Promise<void> {
  const id = CAPACITY_IDS[1];
  const { internals } = fakeOf(run);
  const store = await backend(run);
  const driver = createDriver(store.config);
  const namespace = `conformance-cap-${randomHex(6)}`;
  internals.namespaces.push(namespace);
  let queue: BunQueue | undefined;
  let controller: SummonController | undefined;
  try {
    await driver.connect();
    queue = new BunQueue("work", { namespace, driver, logger: run.logger });
    const scale = run.capabilities.style !== "launch";
    const jobs = scale ? maxUnits + 1 : 1;
    for (let index = 0; index < jobs; index++) {
      await queue.add("conformance", {});
    }
    fill(run, maxUnits);
    controller = deployed(
      run,
      new SummonController(
        withFetchProbe<SummonControllerOptions>(
          {
            driver,
            namespace,
            queue: "work",
            summoner: run.summoner,
            triggers: { onAdd: false, events: false, poll: false },
            cooldown: COOLDOWN_MS,
            backoff: { initial: 100, max: 100 },
            // One failure opens the circuit: an answer counted as a failure shows.
            circuit: { failures: 1, resetAfter: 600_000 },
            budget: { perHour: 10, perDay: 10 },
            ...(scale ? { maxWorkers: maxUnits + 1, jobsPerWorker: 1 } : {}),
            maxLifetime: kitLifetime(run.capabilities),
            logger: run.logger,
          },
          run.fetch,
        ),
      ),
    );
    const first = await controller.check();
    const after = await controller.status();
    run.scanned.push(first, after);
    const outcome = first.action === "summoned" ? first.outcome : first.action;
    if (outcome !== "at-capacity") {
      run.set(
        id,
        "skip",
        `skipped: at the platform's ceiling of ${maxUnits} the controller's check came back ${first.action === "skipped" ? `skipped (${first.reason})` : outcome}${after.last?.detail === undefined ? "" : `: ${after.last.detail}`}, not at-capacity, so there is no at-capacity answer to check`,
      );
      return;
    }
    const now = Date.now();
    const problems: string[] = [];
    if ((after.budget?.hour ?? 0) !== 0 || (after.budget?.day ?? 0) !== 0) {
      problems.push(
        `the budget counted it (${after.budget?.hour ?? 0} this hour, ${after.budget?.day ?? 0} today)`,
      );
    }
    if (after.failures !== 0) {
      problems.push(`the failure count is ${after.failures}`);
    }
    if ((after.backoffUntil ?? 0) > now) {
      problems.push("a backoff is running");
    }
    if ((after.circuitOpenUntil ?? 0) > now) {
      problems.push("the circuit opened");
    }
    if ((after.capacityUntil ?? 0) <= now) {
      problems.push("no capacityUntil ahead was recorded");
    }
    const before = internals.requests.length;
    const second = await controller.check();
    run.scanned.push(second);
    if (second.action !== "skipped" || second.reason !== "at-capacity") {
      problems.push(
        `the next check came back ${second.action === "skipped" ? `skipped (${second.reason})` : second.action === "summoned" ? second.outcome : second.action}, not skipped (at-capacity)`,
      );
    }
    if (internals.requests.length !== before) {
      problems.push(
        `the next check sent ${internals.requests.length - before} request(s) to the platform before capacityUntil`,
      );
    }
    run.set(
      id,
      problems.length === 0 ? "pass" : "fail",
      problems.length === 0
        ? undefined
        : `after an at-capacity answer: ${problems.join("; ")}`,
    );
  } catch (error) {
    run.set(id, "fail", `the controller's check failed: ${run.explain(error)}`);
  } finally {
    await controller?.close().catch(() => {});
    await queue?.close().catch(() => {});
    await driver.purge(namespace).catch(() => {});
    await driver.close().catch(() => {});
    await store.cleanup();
    empty(run);
  }
}
