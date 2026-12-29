import type { FakePlatform } from "@bunnery/jobs/provider/testing";
import {
  assertConformance,
  runProviderConformance,
} from "@bunnery/jobs/provider/testing";
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { myComputeFake } from "./fake";
import { myCompute } from "./provider";

// The kit starts real worker processes: give it time.
setDefaultTimeout(120_000);

let platform: FakePlatform | undefined;
afterEach(async () => await platform?.close());

test("my-compute passes the conformance kit", async () => {
  platform = await myComputeFake();
  const config = {
    url: platform.url,
    pool: "workers",
    apiToken: "test-token-not-a-real-one",
  };
  const report = await runProviderConformance(myCompute, {
    config,
    // Each must be refused, naming the field.
    invalidConfigs: [
      { config: { ...config, pool: "Not Valid" }, path: "pool" },
      { config: { url: platform.url, pool: "workers" }, path: "apiToken" },
    ],
    platform,
  });
  assertConformance(report); // throws with the report when a "must" check fails
  expect(report.checks.filter((check) => check.status === "fail")).toEqual([]);
});
