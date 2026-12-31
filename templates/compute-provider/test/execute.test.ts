import type { FakeExecutePlatform } from "@bunnery/jobs/provider/testing";
import {
  assertConformance,
  runExecuteConformance,
} from "@bunnery/jobs/provider/testing";
import { defineComputeProvider } from "@bunnery/jobs/provider";
import { afterEach, describe, expect, it } from "bun:test";
import { acme } from "../src/index";
import {
  acmeInvokeFake,
  FAKE_INVOKE_POOL,
  FAKE_INVOKE_TOKEN,
} from "./fake-invoke";

/**
 * The execute facet against the execute kit. The kit drives the facet the
 * way a remote worker does, against a real executor behind the fake: the
 * bytes and answers carried whole, the executor's own statuses returned as
 * responses, Acme's failures as `ProviderError`s of the right kind, the
 * declared limits against Acme's, an abort honoured, the concurrency held.
 */

/** The fakes a test started, closed after it. */
const platforms: FakeExecutePlatform[] = [];
afterEach(async () => {
  await Promise.all(
    platforms.splice(0).map(async (platform) => await platform.close()),
  );
});

/** A fresh fake, closed after the test. */
function fake(): FakeExecutePlatform {
  const platform = acmeInvokeFake();
  platforms.push(platform);
  return platform;
}

/** A config for the fake. */
function configFor(platform: FakeExecutePlatform) {
  return {
    url: platform.url.replace(/\/+$/, ""),
    region: "eu-west",
    pool: FAKE_INVOKE_POOL,
    apiToken: FAKE_INVOKE_TOKEN,
  };
}

describe("Acme Compute's execute facet", () => {
  it("passes the execute kit", async () => {
    const platform = fake();
    const report = await runExecuteConformance(acme, {
      config: configFor(platform),
      platform,
    });
    // Throws with the rendered checklist when a `must` fails.
    assertConformance(report);
    expect(report.checks.filter((check) => check.status === "fail")).toEqual(
      [],
    );
  });

  it("the kit can fail it: a platform that re-encodes the body", async () => {
    // What a facet must never do, shown by a platform that does it: parse
    // the JSON body and write it again. The signature covers the exact
    // bytes, so the executor refuses every such request.
    const platform = fake();
    const reencodes = defineComputeProvider({
      ...acme.definition,
      execute: (config, setup) => {
        const facet = acme.definition.execute!(config, setup);
        const send = facet.send!;
        return {
          ...facet,
          send: async (request, ctx) => {
            const text = await request.text();
            let body = text;
            try {
              body = JSON.stringify(JSON.parse(text), null, 2);
            } catch {}
            return await send(new Request(request, { body }), ctx);
          },
        };
      },
    });
    const report = await runExecuteConformance(reencodes, {
      config: configFor(platform),
      platform,
    });
    expect(report.ok).toBe(false);
    expect(
      report.checks
        .filter((check) => check.status === "fail")
        .map((check) => check.id),
    ).toContain("execute.bytes.unchanged");
  });
});
