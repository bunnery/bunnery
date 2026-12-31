/**
 * The conformance run for remote executors in other languages: every check
 * of `helpers/executorConformance.ts`, against an executor in a process of
 * its own, over the wire.
 *
 * It always runs against the TypeScript reference under the same contract,
 * so the checks themselves stay proved. The references in `executors/<lang>/`
 * run when `BUN_JOBS_TEST_EXECUTORS` names them (a comma list, or `all`),
 * each built from its `executor.json` first; unset, they are skipped
 * visibly. A language named whose toolchain is missing fails: a set variable
 * is a claim of coverage. `bun scripts/executors.ts` at the repository's
 * root runs them one language at a time.
 *
 * A reference whose `executor.json` has a `tcp` member also runs the tcp
 * checks of `helpers/executorTcpConformance.ts`: the session spoken frame
 * by frame, then a real worker over each channel it serves. The TypeScript
 * reference runs them too, on `serveTcp`.
 *
 * Each run also has its negative controls: a proxy that breaks every MAC
 * the executor sends must fail the signed-answer and stream checks, one that
 * makes every claim newer must fail the stale-fence check, and a changed
 * self-test input must no longer match.
 */

import type {
  CheckContext,
  ExecutorManifest,
} from "../helpers/executorConformance";
import type { ExternalExecutorSpec } from "../helpers/spawnExecutor";
import type { TcpCheckContext } from "../helpers/executorTcpConformance";
import { readdirSync } from "node:fs";
import process from "node:process";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  bunReferenceSpec,
  buildExecutor,
  CONFORMANCE_CHECKS,
  EXECUTORS_DIR,
  fenceRewritingProxy,
  macFlippingProxy,
  manifestSpec,
  placeOf,
  readManifest,
  runSelfTest,
  selfTestCase,
  startForChecks,
} from "../helpers/executorConformance";
import {
  binarySelfTestCase,
  fenceRewritingTcpProxy,
  macFlippingTcpProxy,
  startForTcp,
  TCP_CHECKS,
} from "../helpers/executorTcpConformance";
import { conformRemoteExecutor } from "../../lib/remote/testing/conform";
import { CONTRACT_NAMES } from "../helpers/contractHandlers";
import { SECRET } from "../helpers/remoteExecutor";

/** The languages `executors/` holds: each folder with an `executor.json`. */
function available(): string[] {
  try {
    return readdirSync(EXECUTORS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((name) => {
        try {
          readManifest(name);
          return true;
        } catch {
          return false;
        }
      })
      .sort();
  } catch {
    return [];
  }
}

/** The languages `BUN_JOBS_TEST_EXECUTORS` names. */
function selected(): string[] {
  const value = (process.env.BUN_JOBS_TEST_EXECUTORS ?? "").trim();
  if (value === "") {
    return [];
  }
  if (value === "all") {
    return available();
  }
  return value
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

/** One executor to run the checks against. */
interface Target {
  label: string;
  spec: (env?: Record<string, string>) => ExternalExecutorSpec;
  manifest?: ExecutorManifest;
  /** Its tcp server's spec and abilities, when it serves the `tcp` binding. */
  tcp?: {
    spec: () => ExternalExecutorSpec;
    seal: boolean;
    channels: readonly string[];
  };
}

const targets: Target[] = [
  {
    label: "bun",
    spec: (env) => bunReferenceSpec(env),
    tcp: {
      spec: () => bunReferenceSpec(),
      seal: true,
      channels: ["unix", "tcp+tls"],
    },
  },
  ...selected().map((lang): Target => {
    const manifest = readManifest(lang);
    const tcp = manifest.tcp;
    return {
      label: lang,
      spec: (env) => manifestSpec(manifest, env),
      manifest,
      ...(tcp === undefined
        ? {}
        : {
            tcp: {
              spec: () => manifestSpec(manifest, {}, "tcp"),
              seal: tcp.seal,
              channels: tcp.channels,
            },
          }),
    };
  }),
];

/** The checks whose failure a broken MAC must cause. */
const MAC_CHECKS = [
  "handshake.full",
  "signing.answer",
  "invoke.echo",
  "stream.sse",
];

for (const target of targets) {
  describe(`remote executor conformance: ${target.label}`, () => {
    const cleanups: (() => unknown)[] = [];
    let ctx: CheckContext;

    beforeAll(async () => {
      if (target.manifest !== undefined) {
        const place = placeOf(target.manifest);
        if (place.where === "none") {
          throw new Error(
            `BUN_JOBS_TEST_EXECUTORS names ${target.label}, but ${place.missing} is not on PATH${target.manifest.docker === undefined ? "" : " and docker is not either"}`,
          );
        }
        await buildExecutor(target.manifest);
      }
      ctx = await startForChecks(target.spec(), cleanups);
    }, 600_000);

    afterAll(async () => {
      for (const cleanup of cleanups.splice(0).reverse()) {
        await cleanup();
      }
    });

    it("vectors.self-test: the signer and the frame codec give Appendix V's answers", async () => {
      const { input, expected } = selfTestCase();
      expect(await runSelfTest(target.spec(), input)).toEqual(expected);
    }, 30_000);

    it("vectors.negative-control: a changed input no longer gives the published answer", async () => {
      const { input, expected } = selfTestCase();
      const sign = input.sign as { body: string | null }[];
      const frames = input.frames as { json: string }[];
      sign[0] = { ...sign[0], body: `${sign[0].body} ` };
      frames[0] = { ...frames[0], json: frames[0].json.replace("}", " }") };
      const answer = await runSelfTest(target.spec(), input);
      expect((answer.sign as string[])[0]).not.toBe(
        (expected.sign as string[])[0],
      );
      expect((answer.frames as string[])[0]).not.toBe(
        (expected.frames as string[])[0],
      );
    }, 30_000);

    for (const check of CONFORMANCE_CHECKS) {
      it(
        check.id,
        async () => {
          if (check.feature !== undefined && !ctx.features.has(check.feature)) {
            console.log(
              `SKIP ${target.label} ${check.id}: the handshake does not list "${check.feature}"`,
            );
            return;
          }
          await check.run(ctx);
        },
        check.timeoutMs ?? 15_000,
      );
    }

    it("tiers: the kit's wire, handlers and process checks pass", async () => {
      // Batches of four, so the keyed-outcomes check has more than one job to key.
      const batched = { EXECUTOR_MAX_BATCH: "4" };
      const executor = await ctx.spawn(batched);
      const report = await conformRemoteExecutor({
        url: executor.url,
        secret: ctx.secret,
        echoName: "echo",
        handlers: CONTRACT_NAMES,
        process: {
          executor,
          spawn: (env = {}) => ctx.spawn({ ...batched, ...env }),
        },
      });
      const failed = report.checks
        .filter((check) => check.status === "fail")
        .map((check) => `${check.id}: ${check.detail ?? ""}`);
      expect(failed, report.toMarkdown()).toEqual([]);
      const skipped = report.checks
        .filter((check) => check.status === "skip")
        .map((check) => `${check.id}: ${check.detail ?? ""}`);
      // Only the e2e tier is left out, since it is not asked for here.
      expect(
        skipped.filter((line) => !line.startsWith("e2e.")),
        "no wire, handlers or process check is skipped",
      ).toEqual([]);
    }, 300_000);

    describe("negative controls", () => {
      const planted: (() => unknown)[] = [];
      afterAll(async () => {
        for (const cleanup of planted.splice(0).reverse()) {
          await cleanup();
        }
      });

      it("a proxy breaking every MAC fails the signed-answer and stream checks", async () => {
        const broken = await startForChecks(target.spec(), planted, (origin) =>
          macFlippingProxy(origin),
        );
        for (const id of MAC_CHECKS) {
          const check = CONFORMANCE_CHECKS.find((entry) => entry.id === id)!;
          if (
            check.feature !== undefined &&
            !broken.features.has(check.feature)
          ) {
            continue;
          }
          let failed = false;
          try {
            await check.run(broken);
          } catch {
            failed = true;
          }
          expect(failed, `${id} fails behind a MAC-breaking proxy`).toBe(true);
        }
      }, 60_000);

      it("a proxy making every claim newer fails the stale-fence check", async () => {
        const unfenced = await startForChecks(
          target.spec(),
          planted,
          (origin) => fenceRewritingProxy(origin, SECRET),
        );
        if (!unfenced.features.has("fencing")) {
          console.log(`SKIP ${target.label}: no fencing advertised`);
          return;
        }
        const check = CONFORMANCE_CHECKS.find(
          (entry) => entry.id === "fencing.stale",
        )!;
        let failed = false;
        try {
          await check.run(unfenced);
        } catch {
          failed = true;
        }
        expect(failed, "fencing.stale fails when no claim is ever older").toBe(
          true,
        );
      }, 30_000);
    });
  });
}

for (const target of targets) {
  const tcp = target.tcp;
  if (tcp === undefined) {
    continue;
  }
  describe(`remote executor conformance: ${target.label} tcp`, () => {
    const cleanups: (() => unknown)[] = [];
    let ctx: TcpCheckContext;

    beforeAll(async () => {
      if (target.manifest !== undefined) {
        await buildExecutor(target.manifest);
      }
      ctx = await startForTcp(tcp.spec(), tcp, cleanups);
    }, 600_000);

    afterAll(async () => {
      for (const cleanup of cleanups.splice(0).reverse()) {
        await cleanup();
      }
    });

    it("vectors.binary: the binary frame codec gives Appendix V's answers", async () => {
      const { input, expected } = binarySelfTestCase(tcp.seal);
      const answer = await runSelfTest(tcp.spec(), input);
      const got: Record<string, unknown> = {
        binary: answer.binary,
        binaryOpen: answer.binaryOpen,
        sealKeys: answer.sealKeys,
      };
      expect(got).toEqual(expected);
    }, 30_000);

    it("vectors.binary-negative-control: a changed input no longer gives the published frame", async () => {
      const { input, expected } = binarySelfTestCase(tcp.seal);
      const [first, ...rest] = input.binary;
      if (first === undefined) {
        throw new Error("the binary vectors have no frame to build");
      }
      const changed = {
        ...input,
        binary: [{ ...first, json: first.json.replace("}", " }") }, ...rest],
      };
      const answer = await runSelfTest(tcp.spec(), changed);
      const built = Array.isArray(answer.binary) ? answer.binary[0] : undefined;
      expect(built).not.toBe(expected.binary[0]);
    }, 30_000);

    for (const check of TCP_CHECKS) {
      it(
        check.id,
        async () => {
          if (check.channel !== undefined && !ctx.channels.has(check.channel)) {
            console.log(
              `SKIP ${target.label} ${check.id}: it does not serve ${check.channel}`,
            );
            return;
          }
          await check.run(ctx);
        },
        check.timeoutMs ?? 15_000,
      );
    }

    it("tcp.drain-any-thread, negative control: a host pid that is not the executor's fails the check instead of skipping it", async () => {
      if (process.platform !== "linux") {
        console.log(
          `SKIP ${target.label}: a thread is signalled on Linux only`,
        );
        return;
      }
      const check = TCP_CHECKS.find(
        (entry) => entry.id === "tcp.drain-any-thread",
      );
      if (check === undefined) throw new Error("no tcp.drain-any-thread check");
      // Where the check itself would skip because no mapping exists, so does
      // this: it is about a wrong mapping, not a missing one.
      const found = await ctx.hostPid(await ctx.spawn());
      if (found === undefined) {
        console.log(
          `SKIP ${target.label}: its process could not be found on the host (docker inspect or /proc could not say)`,
        );
        return;
      }
      // The executor's own pid kept, and a host pid that is not its process:
      // in a container the `docker` client's (no mapping); on the host a
      // `sleep`'s, one thread, so a check that only skipped would pass this,
      // and one that signalled would hit the `sleep` alone.
      const other = Bun.spawn(["sleep", "30"]);
      try {
        const wrong: TcpCheckContext = {
          ...ctx,
          hostPid: async (spawned) => {
            const pids = await ctx.hostPid(spawned);
            if (pids === undefined) return undefined;
            return {
              host: ctx.inContainer ? spawned.pid : other.pid,
              own: pids.own,
            };
          },
        };
        await expect(check.run(wrong)).rejects.toThrow(
          "the host pid is the executor's own",
        );
      } finally {
        other.kill();
      }
    }, 30_000);

    /** Runs `ids` through a proxy in front of the executor; each must fail. */
    async function failsThrough(
      proxyUrl: string,
      ids: readonly string[],
    ): Promise<void> {
      for (const id of ids) {
        const check = TCP_CHECKS.find((each) => each.id === id);
        if (check === undefined) {
          throw new Error(`no tcp check ${id}`);
        }
        let failed = false;
        try {
          await check.run({ ...ctx, url: proxyUrl });
        } catch {
          failed = true;
        }
        expect(failed, `${id} fails through the proxy`).toBe(true);
      }
    }

    it("negative-control.tcp-mac: with every MAC the executor sends broken, the session checks fail", async () => {
      const proxy = await macFlippingTcpProxy(ctx.url);
      try {
        await failsThrough(proxy.url, [
          "tcp.welcome",
          "tcp.ping",
          "tcp.invoke",
        ]);
      } finally {
        proxy.stop();
      }
    }, 60_000);

    it("negative-control.tcp-fence: with every claim rewritten to a newer one, the stale fence goes through", async () => {
      const proxy = await fenceRewritingTcpProxy(ctx.url, ctx.secret);
      try {
        await failsThrough(proxy.url, ["tcp.fencing"]);
      } finally {
        proxy.stop();
      }
    }, 30_000);
  });
}

if (selected().length === 0) {
  it.skip(`executors/<lang>: set BUN_JOBS_TEST_EXECUTORS to a comma list of ${available().join(", ") || "languages"}, or all, to run them`, () => {});
}
