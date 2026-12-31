/**
 * The compute provider conformance kit (`./provider/testing`): tests a
 * provider with no cloud credentials, against a fake of its platform. Its
 * summon facet with {@link runProviderConformance} over a
 * {@link fakePlatform}, its execute facet with {@link runExecuteConformance}
 * over a {@link fakeExecutePlatform}.
 *
 * ```ts
 * import { assertConformance, fakePlatform, runProviderConformance } from "@bunnery/jobs/provider/testing";
 *
 * test("conforms", async () => {
 *   const platform = await fakePlatform({ "POST /v1/runs": async (request, state) => { … } });
 *   try {
 *     assertConformance(await runProviderConformance(acme, { config: { url: platform.url, apiToken: "…" }, platform }));
 *   } finally {
 *     await platform.close();
 *   }
 * });
 * ```
 *
 * Framework-agnostic: it imports no test runner. Passing means the provider
 * behaves correctly against its own fake; it does not mean the platform
 * behaves as the fake does, nor that @bunnery/jobs has reviewed the provider.
 */
import { FIXTURE_WORKER } from "./worker";

export { type ConformanceOptions, runProviderConformance } from "./conformance";
export {
  type ExecuteConformanceOptions,
  runExecuteConformance,
} from "./execute";
export {
  type ExecuteFault,
  type ExecuteRequestRecord,
  type ExecuteResponseRecord,
  type FakeExecutePlatform,
  fakeExecutePlatform,
  type FakeExecutePlatformOptions,
} from "./executeFake";
export {
  type FakeFault,
  type FakePlatform,
  fakePlatform,
  type FakePlatformOptions,
  type FakePlatformState,
  type FakeRoute,
  type FakeUnit,
  type FakeUnitStart,
} from "./fake";
export {
  assertConformance,
  type ConformanceCheck,
  type ConformanceReport,
} from "./report";

/**
 * The kit's fixture worker, an absolute path: the script a self-hosted
 * provider (one with no platform API, run with `platform: "none"`) must be
 * configured to start for the handoff and lifetime checks, e.g.
 * `runProviderConformance(localCompute, { config: { entry: CONFORMANCE_WORKER }, platform: "none" })`.
 * It reads its summon arguments from `argv` and its test settings from the
 * environment the kit passes as the policy's `env`; with none, it runs on
 * the memory driver and exits once idle (about a third of a second).
 */
export const CONFORMANCE_WORKER: string = FIXTURE_WORKER;
