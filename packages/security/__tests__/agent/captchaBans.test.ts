/**
 * CAPTCHA bans (`action: "captcha"`) between agents and the control plane,
 * both ways and across versions:
 *
 * - an agent that asks for them (`GET /agent/bans?…&captcha=1`, every agent
 *   of this version) gets them as they are; any other agent (an older one,
 *   whose engine cannot apply them) gets each as `challenge`. The negative
 *   control is the older agent's wedge: given the `captcha` record as it is,
 *   its engine throws, and its sequence never moves past the batch;
 * - an agent reports them as they are; a control plane that refuses the
 *   batch (an older one) gets it again with them as `challenge`;
 * - every reader takes an action it does not know as `challenge`.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { createSecurity } from "../../lib/index";
import type { Security } from "../../lib/index";
import {
  AGENT_SIGNATURE_HEADER,
  agentEnvelope,
} from "../../lib/agent/protocol";
import { isBanReportBatch } from "../../lib/control/agentRoutes";
import { facts } from "../helpers";
import { agentOn, cleanUp, controlPlane } from "./fixture";

afterAll(cleanUp);

/** The engine an older agent ran: its `ban()` refuses `captcha`, as that version's did. */
function olderEngine(now: () => number): Security {
  const security = createSecurity({ policy: {}, logger: () => {}, now });
  const ban = security.ban.bind(security);
  return new Proxy(security, {
    get(target, key, receiver) {
      if (key === "ban") {
        return (input: Parameters<Security["ban"]>[0]) => {
          if (input.action !== "ban" && input.action !== "challenge") {
            throw new TypeError(
              '@bunnery/security: ban(): action must be "ban" or "challenge"',
            );
          }
          return ban(input);
        };
      }
      const value: unknown = Reflect.get(target, key, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** A fetch that sends what an older agent sent: no `captcha=1` on `GET /agent/bans`. */
function asOlderAgent(
  cp: Awaited<ReturnType<typeof controlPlane>>,
  strip: boolean,
): (url: string | URL | Request, init?: RequestInit) => Promise<Response> {
  return (url, init) => {
    const text = url instanceof Request ? url.url : url.toString();
    return cp.app.fetch(
      new Request(strip ? text.replace("&captcha=1", "") : text, init),
    );
  };
}

describe("captcha bans to agents", () => {
  it("an agent of this version gets them as they are", async () => {
    const cp = await controlPlane();
    const { agent, security } = agentOn(cp);
    await agent.sync();
    const created = await cp.call("POST", "/bans", {
      ip: "203.0.113.9",
      action: "captcha",
      reason: "sign-in failures",
    });
    expect(created.status).toBe(201);
    expect(created.body.action).toBe("captcha");
    await agent.sync();
    expect(security.bans().map((ban) => ban.action)).toEqual(["captcha"]);
  });

  it("an older agent gets them as challenges, and its sequence moves on past them", async () => {
    const cp = await controlPlane();
    const security = olderEngine(cp.clock.now);
    const { agent } = agentOn(cp, { security, fetch: asOlderAgent(cp, true) });
    await agent.sync();
    await cp.call("POST", "/bans", {
      ip: "203.0.113.9",
      action: "captcha",
      reason: "a",
    });
    await cp.call("POST", "/bans", { ip: "203.0.113.10", reason: "b" });
    await agent.sync();
    const seq = agent.status().bans.seq;
    expect(
      security
        .bans()
        .map((ban) => `${ban.subject.value} ${ban.action}`)
        .sort(),
    ).toEqual(["203.0.113.10 ban", "203.0.113.9 challenge"]);
    // A later ban still arrives: nothing is stuck on the captcha record.
    await cp.call("POST", "/bans", { ip: "203.0.113.11", reason: "c" });
    await agent.sync();
    expect(BigInt(agent.status().bans.seq)).toBeGreaterThan(BigInt(seq));
    expect(security.bans().map((ban) => ban.subject.value)).toContain(
      "203.0.113.11",
    );
  });

  it("negative control: served as it is, the older agent wedges on the record", async () => {
    const cp = await controlPlane();
    const security = olderEngine(cp.clock.now);
    // The older engine, but the batch served with `captcha` kept.
    const { agent } = agentOn(cp, { security, fetch: asOlderAgent(cp, false) });
    await agent.sync();
    const before = agent.status().bans.seq;
    await cp.call("POST", "/bans", {
      ip: "203.0.113.9",
      action: "captcha",
      reason: "a",
    });
    await cp.call("POST", "/bans", { ip: "203.0.113.10", reason: "b" });
    await agent.sync();
    await agent.sync();
    expect(agent.status().bans.seq).toBe(before);
  });

  it("reads an action it does not know as a challenge", async () => {
    const { readBanAction } = await import("../../lib/engine/bans");
    expect(
      ["captcha", "challenge", "ban", "quarantine"].map(readBanAction),
    ).toEqual(["captcha", "challenge", "ban", "challenge"]);
    expect(readBanAction(7)).toBeUndefined();
    expect(readBanAction("")).toBeUndefined();
  });
});

describe("captcha bans reported by agents", () => {
  /** An agent whose engine writes a CAPTCHA ban at the second sign-in failure. */
  async function setup(olderPlane: boolean) {
    const cp = await controlPlane();
    const security = createSecurity({
      policy: {
        countedRules: [
          {
            id: "fails",
            event: "auth.failure",
            threshold: 2,
            window: "1m",
            duration: "10m",
            action: "captcha",
          },
        ],
      },
      logger: () => {},
      now: cp.clock.now,
    });
    const sent: string[] = [];
    const { agent } = agentOn(cp, {
      security,
      fetch: async (url, init) => {
        const request = new Request(String(url), init);
        if (request.url.endsWith("/agent/ban-reports")) {
          const body = await request.clone().text();
          sent.push(body);
          // What an older control plane did: refuse a batch with an action it does not know.
          if (olderPlane && body.includes('"action":"captcha"')) {
            const problem = JSON.stringify({
              type: "about:blank",
              status: 400,
              code: "invalid_request",
            });
            return new Response(problem, {
              status: 400,
              headers: {
                "content-type": "application/problem+json",
                [AGENT_SIGNATURE_HEADER]: await agentEnvelope.signEnvelope(
                  problem,
                  {
                    direction: "response",
                    secret: cp.secret,
                    now: cp.clock.now(),
                  },
                ),
              },
            });
          }
        }
        return cp.app.fetch(request);
      },
    });
    await agent.ready;
    const client = facts({ client: "203.0.113.70" });
    await security.signal(client, "auth.failure");
    await security.signal(client, "auth.failure");
    return { cp, agent, sent };
  }

  it("reports them as they are, stored as CAPTCHA bans", async () => {
    const { cp, agent, sent } = await setup(false);
    await agent.reportBans();
    expect(sent).toHaveLength(1);
    const page = await cp.call(
      "GET",
      "/bans?scope=service%3Acheckout&source=auto",
    );
    expect(page.body.items.map((b: { action: string }) => b.action)).toEqual([
      "captcha",
    ]);
  });

  it("isBanReportBatch takes captcha and a later version's action", () => {
    const report = {
      subject: { type: "ip", value: "203.0.113.1" },
      reason: "r",
      createdAt: 1,
      expiresAt: null,
    };
    for (const action of ["captcha", "quarantine"]) {
      expect(
        isBanReportBatch({
          route: "banReports",
          sentAt: 1,
          bans: [{ ...report, action }],
        }),
      ).toBe(true);
    }
    expect(
      isBanReportBatch({
        route: "banReports",
        sentAt: 1,
        bans: [{ ...report, action: 5 }],
      }),
    ).toBe(false);
  });

  it("a control plane that refuses them gets them again as challenges", async () => {
    const { cp, agent, sent } = await setup(true);
    await agent.reportBans().catch(() => {});
    const page = await cp.call(
      "GET",
      "/bans?scope=service%3Acheckout&source=auto",
    );
    const actions = page.body.items.map((b: { action: string }) => b.action);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain('"action":"captcha"');
    expect(sent[1]).toContain('"action":"challenge"');
    expect(actions).toContain("challenge");
  });
});
