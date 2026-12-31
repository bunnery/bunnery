import { afterAll, test } from "bun:test";
import {
  assertConformance,
  fakeExecutePlatform,
  runExecuteConformance,
} from "@bunnery/jobs/provider/testing";
import { fromResponse, readEvent, toRequest } from "./event";
import { myFunctions } from "./provider";

// The platform, faked: a real executor behind its invoke
// API, reached with the adapter's own two functions.
const platform = fakeExecutePlatform({
  limits: {
    maxDurationMs: 60_000,
    maxMessageBytes: 262_144,
  },
  unwrap: async (request) => {
    const event: unknown = await request.json();
    return toRequest(readEvent(event));
  },
  wrap: async (response) => {
    const result = await fromResponse(response);
    return Response.json(result);
  },
});
afterAll(() => platform.close());

test("the provider carries attempts whole", async () => {
  const report = await runExecuteConformance(myFunctions, {
    config: {
      api: platform.url,
      fn: "greetings",
      key: "test-key-not-a-real-one",
    },
    platform,
  });
  assertConformance(report);
});
