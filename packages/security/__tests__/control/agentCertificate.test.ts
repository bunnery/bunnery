/**
 * An agent key bound to a client certificate (control-plane.md §7.1 item
 * 2, mtls plan §4.4, PR-T6): its signed requests must also arrive with the
 * registered certificate, as `clientCertificate(req)` reports it; a key
 * with no certificate behaves as before. Each refusal with its negative
 * control.
 */
import { X509Certificate } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { testCa } from "@bunnery/common/mtls/testing";
import type { IssuedCertificate, TestCa } from "@bunnery/common/mtls/testing";
import {
  AGENT_HEADER,
  AGENT_SIGNATURE_HEADER,
  agentEnvelope,
} from "../../lib/agent/protocol";
import { cleanUp, controlPlane } from "../agent/fixture";

let ca: TestCa;
let bound: IssuedCertificate;
let other: IssuedCertificate;

beforeAll(() => {
  ca = testCa();
  bound = ca.client("checkout-agent");
  other = ca.client("another-agent");
});
afterAll(() => {
  ca.cleanup();
  cleanUp();
});

type ControlPlaneFixture = Awaited<ReturnType<typeof controlPlane>>;

/** Each heartbeat's `sentAt`, so no two are the same signed message. */
let sent = 0;

/** A signed heartbeat from `agent`, with `certificate` when given; the status and the problem's detail. */
async function heartbeat(
  cp: ControlPlaneFixture,
  agent: string,
  secret: string,
  certificate?: IssuedCertificate,
): Promise<{ status: number; detail: unknown }> {
  const body = JSON.stringify({
    route: "heartbeat",
    sentAt: ++sent,
    agentVersion: "test",
    bundle: null,
    bans: { seq: "0", count: 0 },
    health: "ok",
  });
  const signature = await agentEnvelope.signEnvelope(body, {
    direction: "request",
    secret,
    now: cp.clock.now(),
  });
  const response = await cp.app.fetch(
    new Request(`http://cp.test${cp.api.basePath}/agent/heartbeat`, {
      method: "POST",
      headers: {
        [AGENT_HEADER]: agent,
        [AGENT_SIGNATURE_HEADER]: signature,
        "content-type": "application/json",
      },
      body,
    }),
    certificate === undefined
      ? {}
      : { clientCertificate: new X509Certificate(certificate.cert) },
  );
  const text = await response.text();
  return {
    status: response.status,
    detail:
      response.status === 200
        ? undefined
        : (JSON.parse(text) as { detail?: unknown }).detail,
  };
}

describe("an agent key bound to a client certificate", () => {
  it("is accepted only with that certificate", async () => {
    const cp = await controlPlane();
    const thumbprint = `x5t#S256:${bound.thumbprint}`;
    const made = await cp.call("POST", "/agents", {
      id: "checkout-2",
      service: "checkout",
      certificate: [thumbprint],
    });
    expect(made.status).toBe(201);
    expect(made.body.agent.certificate).toEqual([thumbprint]);
    expect(
      (await cp.call("GET", "/agents/checkout-2")).body.certificate,
    ).toEqual([thumbprint]);
    const secret = made.body.secret as string;

    expect(await heartbeat(cp, "checkout-2", secret, bound)).toEqual({
      status: 200,
      detail: undefined,
    });
    expect(await heartbeat(cp, "checkout-2", secret)).toEqual({
      status: 401,
      detail:
        "this agent's key is bound to a client certificate, and the request arrived with none whose thumbprint is known",
    });
    expect(await heartbeat(cp, "checkout-2", secret, other)).toEqual({
      status: 401,
      detail:
        "this agent's key is bound to a client certificate, and the request arrived with another",
    });
  });

  it("keeps its certificate across a rotation", async () => {
    const cp = await controlPlane();
    const made = await cp.call("POST", "/agents", {
      id: "checkout-2",
      service: "checkout",
      certificate: [`x5t#S256:${bound.thumbprint}`],
    });
    const rotated = await cp.call("POST", "/agents/checkout-2/rotate", {
      revision: made.body.agent.revision,
    });
    expect(rotated.status).toBe(200);
    const secret = rotated.body.secret as string;
    expect((await heartbeat(cp, "checkout-2", secret)).status).toBe(401);
    expect((await heartbeat(cp, "checkout-2", secret, bound)).status).toBe(200);
  });

  it("negative control: a key bound to none is accepted with or without a certificate", async () => {
    const cp = await controlPlane();
    expect((await cp.call("GET", "/agents/checkout-1")).body.certificate).toBe(
      undefined,
    );
    expect((await heartbeat(cp, "checkout-1", cp.secret)).status).toBe(200);
    expect((await heartbeat(cp, "checkout-1", cp.secret, other)).status).toBe(
      200,
    );
  });

  it("refuses a thumbprint in another form, or an empty list", async () => {
    const cp = await controlPlane();
    for (const certificate of [[bound.thumbprint], []]) {
      const refused = await cp.call("POST", "/agents", {
        id: "checkout-3",
        service: "checkout",
        certificate,
      });
      expect(refused.status, JSON.stringify(certificate)).toBe(400);
    }
    expect((await cp.call("GET", "/agents/checkout-3")).status).toBe(404);
  });
});
