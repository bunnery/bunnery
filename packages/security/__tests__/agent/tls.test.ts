/**
 * `connectAgent`'s `tls` option: the agent reaches a control plane behind
 * mTLS (a `Bun.serve` listener built with @bunnery/common's `mtls()`, on a
 * throwaway CA) with its client certificate, through the default fetch; the
 * same agent without the certificate, or without the option, is refused at
 * the handshake (the negative controls). A custom fetch receives the options
 * as `init.tls`.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { noopLogger } from "@bunnery/common";
import { mtls } from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";
import { agentOn, cleanUp, controlPlane } from "./fixture";

const ca = testCa();
const serverCert = ca.server();
const agentCert = ca.client("checkout-1");
afterAll(() => {
  cleanUp();
  ca.cleanup();
});

/** The control plane `cp`, served over TLS that requires a client certificate of the test CA. */
function behindMtls(cp: Awaited<ReturnType<typeof controlPlane>>) {
  const served = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    tls: mtls({
      cert: serverCert.cert,
      key: serverCert.key,
      clientCa: ca.cert,
      logger: noopLogger,
    }),
    fetch: (request) => cp.app.fetch(request),
  });
  return {
    url: `https://127.0.0.1:${served.port}${cp.api.basePath}`,
    stop: () => served.stop(true),
  };
}

describe("connectAgent's tls", () => {
  it("pulls the bundle from a control plane behind mTLS with the agent's certificate", async () => {
    const cp = await controlPlane();
    const front = behindMtls(cp);
    try {
      const { agent } = agentOn(cp, {
        url: front.url,
        fetch: undefined,
        tls: { ca: ca.cert, cert: agentCert.cert, key: agentCert.key },
      });
      await agent.ready;
      await agent.sync();
      const status = agent.status();
      expect(status.lastError).toBeNull();
      expect(status.bundle).toMatchObject({ keyId: "sk_test" });
      await agent.close();
    } finally {
      await front.stop();
    }
  });

  it("is refused without the certificate, and without tls at all (negative controls)", async () => {
    const cp = await controlPlane();
    const front = behindMtls(cp);
    try {
      for (const tls of [{ ca: ca.cert }, undefined]) {
        const { agent } = agentOn(cp, {
          url: front.url,
          fetch: undefined,
          tls,
        });
        await agent.ready;
        await agent.sync();
        const status = agent.status();
        expect(status.bundle).toBeNull();
        expect(status.lastError).toStartWith("pulling");
        await agent.close();
      }
    } finally {
      await front.stop();
    }
  });

  it("hands the options to a custom fetch as init.tls, on every request", async () => {
    const cp = await controlPlane();
    const tls = { ca: ca.cert, cert: agentCert.cert, key: agentCert.key };
    const seen: unknown[] = [];
    const { agent } = agentOn(cp, {
      tls,
      fetch: (url, init) => {
        seen.push(init.tls);
        return cp.app.fetch(new Request(url, init));
      },
    });
    await agent.ready;
    await agent.sync();
    await agent.heartbeat();
    expect(agent.status().bundle).not.toBeNull();
    expect(seen.length).toBeGreaterThanOrEqual(3);
    for (const given of seen) expect(given).toBe(tls);
    await agent.close();
  });
});
