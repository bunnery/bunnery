/**
 * The execute kit, host side: two providers that conform (the built-in
 * HTTPS one, and a plugin's invoke-API one whose platform wraps every
 * request), then each kind of broken facet failing the check that reads
 * it, and nothing else.
 */
import type { ExecuteFacet } from "../../../lib/provider/index";
import type { FakeExecutePlatform } from "../../../lib/provider/testing/executeFake";
import type { ConformanceReport } from "../../../lib/provider/testing/report";
import { getPort } from "@bunnery/common";
import { afterAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  exchangeTransport,
  ProviderError,
} from "../../../lib/provider/index";
import { configureProvider } from "../../../lib/provider/define";
import { runExecuteConformance } from "../../../lib/provider/testing/execute";
import { fakeExecutePlatform } from "../../../lib/provider/testing/executeFake";
import { httpsExecute } from "../../../lib/providers/https";
import { tcpListen } from "../../../lib/providers/tcp";

setDefaultTimeout(60_000);

const platforms: FakeExecutePlatform[] = [];
afterAll(async () => {
  await Promise.all(platforms.map(async (platform) => await platform.close()));
});

/** A fake, closed after the file. */
function track(platform: FakeExecutePlatform): FakeExecutePlatform {
  platforms.push(platform);
  return platform;
}

/** The ids of the checks that failed, and of those that warned. */
function failed(report: ConformanceReport): string[] {
  return report.checks
    .filter((check) => check.status === "fail" || check.status === "warn")
    .map((check) => check.id);
}

/** A check's status. */
function statusOf(report: ConformanceReport, id: string): string | undefined {
  return report.checks.find((check) => check.id === id)?.status;
}

/** What the Acme invoke API carries: a request, as JSON. */
interface Wrapped {
  url: string;
  headers: [string, string][];
  body: string;
}

/** The Acme platform's real limits. */
const ACME_LIMITS = {
  maxDurationMs: 900_000,
  maxMessageBytes: 6 * 1024 * 1024,
  maxConcurrency: 4,
};

/**
 * The Acme platform: an invoke API at `/invoke/<fn>` that takes the request
 * as JSON (`body` base64) and answers the executor's response the same way,
 * behind a token. Its own failures are plain HTTP statuses on the invoke.
 */
function acmePlatform(): FakeExecutePlatform {
  return track(
    fakeExecutePlatform({
      limits: ACME_LIMITS,
      unwrap: async (incoming) => {
        if (
          incoming.headers.get("x-acme-token") !==
          "acme-token-not-a-real-secret"
        ) {
          throw new Error("the fake was called without its token");
        }
        const wrapped = (await incoming.json()) as Wrapped;
        return new Request(wrapped.url, {
          method: "POST",
          headers: wrapped.headers,
          body: Uint8Array.fromBase64(wrapped.body),
        });
      },
      wrap: async (response) =>
        Response.json({
          status: response.status,
          headers: [...response.headers],
          body: new Uint8Array(await response.arrayBuffer()).toBase64(),
        }),
    }),
  );
}

/** What a broken Acme facet gets wrong. */
type Defect =
  | "reencodes"
  | "drops-id"
  | "throws-on-status"
  | "plain-errors"
  | "ignores-abort"
  | "overclaims";

/** The kind each platform status means, as Acme documents them. */
const KINDS: Record<
  number,
  "auth" | "throttled" | "misconfigured" | "transient"
> = {
  403: "auth",
  429: "throttled",
  404: "misconfigured",
  503: "transient",
};

/** The Acme provider, broken one way when `defect` is set. */
function acmeProvider(defect?: Defect) {
  return defineComputeProvider<{ api: string; fn: string; token: string }>({
    name: "@acme/bun-jobs-provider-acme",
    version: "1.0.0",
    kind: "acme",
    apiVersion: {
      core: COMPUTE_PROVIDER_API.core,
      execute: COMPUTE_PROVIDER_API.execute,
    },
    secrets: ["token"],
    execute: (config): ExecuteFacet =>
      exchangeTransport({
        binding: "acme-invoke",
        maxDurationMs:
          defect === "overclaims" ? 3_600_000 : ACME_LIMITS.maxDurationMs,
        maxMessageBytes: ACME_LIMITS.maxMessageBytes,
        maxConcurrency: ACME_LIMITS.maxConcurrency,
        confidential: true,
        locate: async () => ({
          url: `https://acme.invalid/functions/${config.fn}`,
          label: `acme:${config.fn}`,
        }),
        send: async (request, ctx) => {
          let body: Uint8Array = new Uint8Array(await request.arrayBuffer());
          if (defect === "reencodes") {
            body = new TextEncoder().encode(
              JSON.stringify(JSON.parse(new TextDecoder().decode(body))),
            );
          }
          const headers = [...request.headers].filter(
            ([name]) => defect !== "drops-id" || name !== "bun-jobs-id",
          );
          const wrapped: Wrapped = {
            url: ctx.endpoint.url,
            headers,
            body: body.toBase64(),
          };
          let invoked: Response;
          try {
            invoked = await ctx.fetch(`${config.api}invoke/${config.fn}`, {
              method: "POST",
              headers: { "x-acme-token": config.token },
              body: JSON.stringify(wrapped),
              ...(defect === "ignores-abort" ? {} : { signal: ctx.signal }),
            });
          } catch (error) {
            throw new ProviderError("the invoke failed", "transient", {
              cause: error,
            });
          }
          if (!invoked.ok) {
            await invoked.arrayBuffer();
            if (defect === "plain-errors") {
              throw new Error(`invoke answered ${invoked.status}`);
            }
            throw new ProviderError(
              `invoke answered ${invoked.status}`,
              KINDS[invoked.status] ?? "transient",
            );
          }
          const answer = (await invoked.json()) as {
            status: number;
            headers: [string, string][];
            body: string;
          };
          if (defect === "throws-on-status" && answer.status >= 400) {
            throw new ProviderError(
              `the executor answered ${answer.status}`,
              "transient",
            );
          }
          return new Response(Uint8Array.fromBase64(answer.body), {
            status: answer.status,
            headers: answer.headers,
          });
        },
      }),
  });
}

/** Runs the kit on the Acme provider, against a fresh Acme fake. */
async function acme(defect?: Defect): Promise<ConformanceReport> {
  const platform = acmePlatform();
  return await runExecuteConformance(acmeProvider(defect), {
    config: {
      api: platform.url,
      fn: "media",
      token: "acme-token-not-a-real-secret",
    },
    platform,
  });
}

describe("runExecuteConformance", () => {
  it("passes the HTTPS provider, whose platform is the executor's own endpoint", async () => {
    const platform = track(fakeExecutePlatform({ passThrough: true }));
    const report = await runExecuteConformance(httpsExecute, {
      config: { url: platform.url },
      platform,
    });
    expect(failed(report), report.toMarkdown()).toEqual([]);
    expect(statusOf(report, "execute.streaming.live")).toBe("pass");
    expect(statusOf(report, "execute.bytes.near-limit")).toBe("pass");
    expect(statusOf(report, "execute.statuses.platform-failures")).toBe("skip");
    expect(report.ok).toBe(true);
  });

  it("passes a plugin's invoke-API provider whose platform wraps every request", async () => {
    const report = await acme();
    expect(failed(report), report.toMarkdown()).toEqual([]);
    for (const id of [
      "execute.locate.answers",
      "execute.bytes.unchanged",
      "execute.statuses.platform-failures",
      "execute.limits.declared",
      "execute.concurrency.in-flight",
    ]) {
      expect(statusOf(report, id), id).toBe("pass");
    }
    expect(statusOf(report, "execute.streaming.live")).toBe("skip");
  });

  it("fails the bytes check of a facet that re-encodes the body", async () => {
    expect(failed(await acme("reencodes"))).toEqual([
      "execute.bytes.unchanged",
    ]);
  });

  it("fails the bytes check of a facet that drops a protocol header", async () => {
    expect(failed(await acme("drops-id"))).toEqual(["execute.bytes.unchanged"]);
  });

  it("fails the statuses check of a facet that throws on the executor's own refusals", async () => {
    expect(failed(await acme("throws-on-status"))).toEqual([
      "execute.statuses.executor-answers",
    ]);
  });

  it("fails the platform-failure check of a facet that throws plain errors", async () => {
    const report = await acme("plain-errors");
    expect(failed(report)).toEqual(["execute.statuses.platform-failures"]);
    expect(
      report.checks.find(
        (check) => check.id === "execute.statuses.platform-failures",
      )?.detail,
    ).toContain("not a ProviderError");
  });

  it("fails the abort check of a facet that does not pass the signal on", async () => {
    expect(failed(await acme("ignores-abort"))).toEqual([
      "execute.limits.abort",
    ]);
  });

  it("fails the truthfulness check of a facet that declares more than the platform allows", async () => {
    const report = await acme("overclaims");
    expect(failed(report)).toEqual(["execute.limits.declared"]);
    expect(
      report.checks.find((check) => check.id === "execute.limits.declared")
        ?.detail,
    ).toContain(
      "maxDurationMs is declared 3600000, above the platform's 900000",
    );
  });

  it("fails the streaming check of a facet that reads the whole answer before returning it", async () => {
    const platform = track(fakeExecutePlatform({ passThrough: true }));
    const buffering = defineComputeProvider<{ url: string }>({
      name: "buffering-test",
      version: "1.0.0",
      kind: "buffering",
      apiVersion: {
        core: COMPUTE_PROVIDER_API.core,
        execute: COMPUTE_PROVIDER_API.execute,
      },
      execute: (config) =>
        exchangeTransport({
          binding: "http",
          maxDurationMs: 60_000,
          maxMessageBytes: 1_048_576,
          streaming: true,
          locate: async () => ({ url: config.url }),
          send: async (request, ctx) => {
            const response = await ctx.fetch(request, { signal: ctx.signal });
            return new Response(await response.arrayBuffer(), response);
          },
        }),
    });
    const report = await runExecuteConformance(buffering, {
      config: { url: platform.url },
      platform,
    });
    expect(failed(report)).toEqual(["execute.streaming.live"]);
    expect(
      report.checks.find((check) => check.id === "execute.streaming.live")
        ?.detail,
    ).toContain("holds the frames back");
  });

  it("the tamper check can fail: with a fake that does not tamper, the changed answer it expects never comes", async () => {
    const platform = acmePlatform();
    const inert: FakeExecutePlatform = { ...platform, tamper: () => {} };
    const report = await runExecuteConformance(acmeProvider(), {
      config: {
        api: platform.url,
        fn: "media",
        token: "acme-token-not-a-real-secret",
      },
      platform: inert,
    });
    expect(failed(report)).toEqual(["execute.response.tamper-visible"]);
  });

  it("passes the shape check of a session the executors dial into (direction reverse, listen)", async () => {
    const platform = track(fakeExecutePlatform());
    const report = await runExecuteConformance(tcpListen, {
      config: { url: `tcp://127.0.0.1:${await getPort()}` },
      platform,
    });
    expect(failed(report), report.toMarkdown()).toEqual([]);
    expect(statusOf(report, "execute.shape.members")).toBe("pass");
  });

  it("fails the shape check of a reverse session that also has open", async () => {
    const platform = track(fakeExecutePlatform());
    const configured = configureProvider(tcpListen, {
      url: `tcp://127.0.0.1:${await getPort()}`,
    });
    const facet = configured.execute;
    expect(facet?.listen).toBeFunction();
    if (facet === undefined) {
      return;
    }
    const report = await runExecuteConformance(
      {
        ...configured,
        execute: {
          ...facet,
          open: async () => await Promise.reject(new Error("never opened")),
        },
      },
      { platform },
    );
    expect(failed(report)).toEqual(["execute.shape.members"]);
    expect(
      report.checks.find((check) => check.id === "execute.shape.members")
        ?.detail,
    ).toBe(
      'shape "session" with direction "reverse" needs listen and no open or send',
    );
  });
});
