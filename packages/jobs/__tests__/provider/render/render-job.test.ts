import type {
  ProviderCallContext,
  SummonRequest,
} from "../../../lib/provider/index";
import type { FakeRender } from "./fake-render";
import { noopLogger } from "@bunnery/common";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";
import process from "node:process";
import { ProviderError } from "../../../lib/provider/index";
import {
  assertConformance,
  runProviderConformance,
} from "../../../lib/provider/testing/index";
import { renderJob } from "../../../lib/providers/render";
import {
  shellWord,
  startCommand,
  waitOf,
} from "../../../lib/providers/render/shared";
import {
  FAKE_COMMAND,
  FAKE_RENDER_KEY,
  FAKE_SERVICE,
  renderFake,
} from "./fake-render";

/**
 * `renderJob` against a fake of Render's REST API (`fake-render.ts`): the
 * conformance kit, the exact job create, the start command's quoting read
 * back by a shell and without one, following and cancelling a job, the
 * error table and `validate()`. No Render account: the fake follows Render's
 * API reference.
 */

// The kit starts real worker processes.
setDefaultTimeout(120_000);

const fakes: FakeRender[] = [];
afterEach(async () => {
  await Promise.all(
    fakes.splice(0).map(async (fake) => await fake.platform.close()),
  );
});

// The key's variable is set by some tests; put back after the file.
const fromEnv = process.env.RENDER_API_KEY;
beforeAll(() => {
  delete process.env.RENDER_API_KEY;
});
afterAll(() => {
  if (fromEnv === undefined) delete process.env.RENDER_API_KEY;
  else process.env.RENDER_API_KEY = fromEnv;
});

/** A fresh fake, closed after the test. */
async function fake(
  options: Parameters<typeof renderFake>[0] = {},
): Promise<FakeRender> {
  const made = await renderFake(options);
  fakes.push(made);
  return made;
}

/** A config for the fake. */
function configFor(render: FakeRender, extra: Record<string, unknown> = {}) {
  return {
    service: FAKE_SERVICE,
    command: FAKE_COMMAND,
    apiKey: FAKE_RENDER_KEY,
    endpoint: render.endpoint,
    ...extra,
  };
}

/** A call context over the real fetch, as the controller gives one. */
function context(): ProviderCallContext {
  return {
    signal: new AbortController().signal,
    logger: noopLogger,
    fetch,
    now: () => Date.now(),
  };
}

/** A request as the controller builds one. */
function request(overrides: Partial<SummonRequest> = {}): SummonRequest {
  return {
    namespace: "app",
    queue: "emails",
    id: "sm_rnd00000000000000000000000",
    dedupeKey: "sm_rnd00000000000000000000000",
    count: 1,
    target: 1,
    demand: {} as SummonRequest["demand"],
    reason: "backlog" as SummonRequest["reason"],
    env: {},
    argv: [
      "--bun-jobs-summon-id=sm_rnd00000000000000000000000",
      "--bun-jobs-summon-kind=render",
      "--bun-jobs-summon-namespace=app",
      "--bun-jobs-summon-queue=emails",
      "--bun-jobs-summon-queue=work.b_c-2",
      "--bun-jobs-summon-max-lifetime-ms=1200000",
    ],
    maxLifetimeMs: 1_200_000,
    ...overrides,
  };
}

describe("renderJob", () => {
  it("passes the conformance kit", async () => {
    // The kit sends its own canary for the declared apiKey.
    const render = await fake({ verify: "shape" });
    const config = configFor(render);
    const report = await runProviderConformance(renderJob, {
      config,
      invalidConfigs: [
        { config: { ...config, service: "jobs-worker" }, path: "service" },
        { config: { ...config, command: "" }, path: "command" },
        {
          config: { ...config, command: "bun worker.ts\nrm -rf /" },
          path: "command",
        },
        { config: { ...config, apiKey: "" }, path: "apiKey" },
        { config: { ...config, plan: "Starter Plan" }, path: "plan" },
        {
          config: { ...config, endpoint: "ftp://api.example.com" },
          path: "endpoint",
        },
        { config: { ...config, bootBudget: 10 }, path: "bootBudget" },
      ],
      platform: render.platform,
    });
    assertConformance(report);
    expect(report.checks.filter((check) => check.status === "warn")).toEqual(
      [],
    );
    expect(
      report.checks
        .filter((check) => check.status === "skip")
        .map((check) => check.id),
    ).toEqual([
      "summon.capabilities.scale-has-release",
      "summon.capabilities.wake-has-pool-size",
      // No dedupe token: a job takes none.
      "summon.capabilities.dedupe-charset",
      "summon.dedupe.token-is-key",
      "summon.dedupe.same-key-one-unit",
      "summon.concurrency.same-id-one-unit",
      // No limits.maxUnits on the fake: the at-capacity checks.
      "summon.capacity.version-gate",
      "summon.capacity.no-cost",
      "summon.scale.target-idempotent",
      "summon.scale.release-to-zero",
      // A job cannot be given a shorter cap than Render's 30 days.
      "summon.lifetime.enforced",
      "summon.handoff.scale-down",
    ]);
    for (const id of [
      "summon.secrets.no-leak",
      "summon.argv.round-trip",
      "summon.capabilities.platform-limits",
    ]) {
      expect(report.checks.find((check) => check.id === id)?.status, id).toBe(
        "pass",
      );
    }
  });

  it("creates a job whose start command is the command, then each argument", async () => {
    const render = await fake();
    const facet = renderJob(configFor(render, { plan: "starter" })).summon;
    const result = await facet.summon(request(), context());
    expect(result).toEqual({
      status: "started",
      handles: ["unit-1"],
    });
    expect(render.creates).toEqual([
      {
        startCommand: `${FAKE_COMMAND} ${request().argv.join(" ")}`,
        planId: "starter",
      },
    ]);
    expect(render.argvs).toEqual([[...request().argv]]);
    expect(render.calls).toEqual([`POST /v1/services/${FAKE_SERVICE}/jobs`]);
    expect(render.authorizations).toEqual([`Bearer ${FAKE_RENDER_KEY}`]);
  });

  it("sends the summon arguments in words a platform without a shell reads the same", async () => {
    const render = await fake({ shell: false });
    await renderJob(configFor(render)).summon.summon(request(), context());
    expect(render.argvs).toEqual([[...request().argv]]);
  });

  it("quotes any argument a shell would read differently", async () => {
    const tricky = [
      "it's",
      "a b",
      "$HOME",
      "`id`",
      "*",
      "~",
      'say "hi"',
      "",
      "semi;colon",
      "back\\slash",
    ];
    expect(shellWord("--bun-jobs-summon-queue=work.b_c-2")).toBe(
      "--bun-jobs-summon-queue=work.b_c-2",
    );
    expect(shellWord("it's")).toBe("'it'\\''s'");
    // Read back by a real shell, every one comes back as it was sent.
    const render = await fake();
    await renderJob(configFor(render)).summon.summon(
      request({ argv: tricky }),
      context(),
    );
    expect(render.argvs).toEqual([tricky]);
    expect(startCommand("bun worker.ts", [])).toBe("bun worker.ts");
  });

  it("follows a job, and cancels it", async () => {
    const render = await fake();
    const facet = renderJob(configFor(render)).summon;
    const result = await facet.summon(request(), context());
    const handles = result.status === "started" ? result.handles : [];
    expect(await facet.status!(handles, context())).toEqual([
      { handle: handles[0], state: "pending", detail: "pending" },
    ]);
    await facet.cancel!(handles, context());
    expect((await render.platform.units()).map((unit) => unit.state)).toEqual([
      "exited",
    ]);
    expect(await facet.status!(handles, context())).toEqual([
      { handle: handles[0], state: "exited", detail: "canceled" },
    ]);
    // A job Render no longer has is unknown, and cancelling it is no error;
    // a handle that is not a job id is never sent.
    const gone = "job-99999999999999999999";
    const before = render.calls.length;
    expect(await facet.status!([gone, "../services"], context())).toEqual([
      { handle: gone, state: "unknown" },
      { handle: "../services", state: "unknown" },
    ]);
    await facet.cancel!([gone, "../services"], context());
    expect(render.calls.slice(before)).toEqual([
      `GET /v1/services/${FAKE_SERVICE}/jobs/${gone}`,
      `POST /v1/services/${FAKE_SERVICE}/jobs/${gone}/cancel`,
    ]);
  });

  it("answers a job refused for room as unavailable", async () => {
    const render = await fake();
    render.platform.inject("capacity-200");
    expect(
      await renderJob(configFor(render)).summon.summon(request(), context()),
    ).toEqual({ status: "unavailable", reason: "insufficient_capacity" });
  });

  it("reads Render's code before its status, and its rate-limit headers", async () => {
    const render = await fake();
    const facet = renderJob(configFor(render)).summon;
    render.platform.inject("throttled", { retryAfterMs: 7_000 });
    expect(
      await facet.summon(request(), context()).catch((error: unknown) => error),
    ).toMatchObject({
      kind: "throttled",
      status: 429,
      retryAfterMs: 7_000,
      message: "Render answered 429",
    });
    render.platform.inject("auth");
    expect(
      await facet.summon(request(), context()).catch((error: unknown) => error),
    ).toMatchObject({
      kind: "auth",
      platformCode: "insufficient_token_scope",
      message: "Render answered 403 insufficient_token_scope",
    });
    render.platform.inject("quota");
    expect(
      await facet.summon(request(), context()).catch((error: unknown) => error),
    ).toMatchObject({ kind: "quota", status: 402 });
    const error = await facet
      .summon(request(), context())
      .then(() => undefined);
    expect(error).toBeUndefined();
  });

  it("waits for Retry-After, then Ratelimit-Reset as a date or a delay, then a minute", () => {
    const now = 1_766_700_000_000;
    const answer = (headers: Record<string, string>) =>
      new Response(null, { status: 429, headers });
    expect(waitOf(answer({ "retry-after": "3" }), now)).toBe(3_000);
    expect(
      waitOf(answer({ "retry-after": "3", "ratelimit-reset": "45" }), now),
    ).toBe(3_000);
    expect(waitOf(answer({ "ratelimit-reset": "45" }), now)).toBe(45_000);
    expect(
      waitOf(answer({ "ratelimit-reset": String(now / 1_000 + 12) }), now),
    ).toBe(12_000);
    // A reset already past is no wait.
    expect(
      waitOf(answer({ "ratelimit-reset": String(now / 1_000 - 5) }), now),
    ).toBe(0);
    expect(waitOf(answer({ "retry-after": "soon" }), now)).toBeUndefined();
  });

  it("throws a mapped error, never the platform's message", async () => {
    const render = await fake();
    render.platform.inject("misconfigured");
    const error = await renderJob(configFor(render))
      .summon.summon(request(), context())
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({
      kind: "misconfigured",
      message: "Render answered 404",
    });
    expect((error as Error).message).not.toContain("not found");
  });

  it("refuses the policy's env, when the controller binds and on a summon", async () => {
    const render = await fake();
    const facet = renderJob(configFor(render)).summon;
    const withEnv = request({ env: { APP_ENV: "production" } });
    expect(() => facet.preflight!(withEnv)).toThrow(
      "a Render job's environment is its base service's: set the policy's env on the service instead",
    );
    expect(
      await facet.summon(withEnv, context()).catch((caught: unknown) => caught),
    ).toMatchObject({ kind: "misconfigured" });
    expect(render.creates).toEqual([]);
  });

  it("validate() checks the key and the service", async () => {
    const render = await fake();
    expect(await renderJob(configFor(render)).validate()).toEqual([
      { id: "apiKey", status: "pass" },
      { id: "service", status: "pass", detail: FAKE_SERVICE },
    ]);
    expect(render.creates).toEqual([]);
    expect(
      await renderJob(configFor(render, { apiKey: "rnd_wrong" })).validate(),
    ).toEqual([
      { id: "apiKey", status: "fail", detail: "Render answered 401" },
    ]);
    const missing = await renderJob(
      configFor(render, { service: "srv-nosuchservice0000000" }),
    ).validate();
    expect(missing[1]).toEqual({
      id: "service",
      status: "fail",
      detail: "no service srv-nosuchservice0000000",
    });
    const site = await fake({ type: "static_site" });
    expect((await renderJob(configFor(site)).validate())[1]).toEqual({
      id: "service",
      status: "fail",
      detail: `service ${FAKE_SERVICE} is a static site, which cannot run a job`,
    });
    const suspended = await fake({ suspended: true });
    expect((await renderJob(configFor(suspended)).validate())[2]).toEqual({
      id: "suspended",
      status: "warn",
      detail: `service ${FAKE_SERVICE} is suspended: its jobs may not start`,
    });
  });

  it("reads RENDER_API_KEY once, when configured, and requires a key", async () => {
    const render = await fake();
    process.env.RENDER_API_KEY = FAKE_RENDER_KEY;
    const provider = renderJob({
      service: FAKE_SERVICE,
      command: FAKE_COMMAND,
      endpoint: render.endpoint,
    });
    delete process.env.RENDER_API_KEY;
    expect(provider.describe()).toEqual({
      service: FAKE_SERVICE,
      command: FAKE_COMMAND,
      apiAccess: "RENDER_API_KEY",
    });
    // Read already: the variable going away changes nothing.
    expect(await provider.summon.summon(request(), context())).toMatchObject({
      status: "started",
    });
    expect(() =>
      renderJob({ service: FAKE_SERVICE, command: FAKE_COMMAND }),
    ).toThrow("apiKey is required: pass it, or set RENDER_API_KEY");
  });

  it("declares a container per job, one job per start and Render's 30 days", () => {
    const { capabilities } = renderJob({
      service: FAKE_SERVICE,
      command: FAKE_COMMAND,
      apiKey: FAKE_RENDER_KEY,
    }).summon;
    expect(capabilities).toMatchObject({
      style: "launch",
      dedupe: { kind: "none" },
      passes: "argv",
      shutdown: { signal: "SIGTERM", graceMs: 30_000, graceMaxMs: 300_000 },
      maxLifetimeMs: 2_592_000_000,
      enforcesLifetime: false,
      maxCountPerCall: 1,
      isolation: { boundary: "container", perJob: false, egress: "open" },
    });
  });

  it("describes itself without the key", () => {
    const provider = renderJob({
      service: FAKE_SERVICE,
      command: FAKE_COMMAND,
      apiKey: FAKE_RENDER_KEY,
      plan: "starter",
    });
    expect(provider.provider).toMatchObject({
      name: "@bunnery/jobs:render",
      kind: "render",
    });
    expect(JSON.stringify(provider.describe())).not.toContain(FAKE_RENDER_KEY);
    expect(provider.describe()).toEqual({
      service: FAKE_SERVICE,
      command: FAKE_COMMAND,
      plan: "starter",
      apiAccess: "option",
    });
  });
});
