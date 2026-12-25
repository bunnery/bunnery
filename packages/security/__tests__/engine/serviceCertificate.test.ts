/**
 * Service identity by client certificate (mtls plan §4.4, PR-T6): a
 * service's `certificate` thumbprints matched against the request's
 * `certificateThumbprint` fact, beside the token verifiers, and the
 * policy's refusal of a thumbprint in any other form. Each with its
 * negative control.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "bun:test";
import {
  compilePolicy,
  createSecurity,
  requestFacts,
  SecurityPolicyError,
} from "../../lib/index";
import type { Decision, RequestFacts, SecurityPolicy } from "../../lib/index";
import { validatePolicy } from "../../lib/policy/schema";

const SECRET = "the-certificate-test-secret-32-bytes!";

/** Two thumbprints in the one form (43 base64url characters). */
const BILLING = createHash("sha256").update("billing").digest("base64url");
const NEXT = createHash("sha256").update("billing-next").digest("base64url");
const STRANGER = createHash("sha256").update("stranger").digest("base64url");

const TOKEN = "svc-token-reports-0123456789";
const VERIFIER = `sha256:${createHash("sha256").update(TOKEN).digest("hex")}`;

/** billing-api by its certificate (two during a rotation), reports by its token; a block on the shared egress address. */
const policy = (exempt?: ("lists" | "bans")[]): SecurityPolicy => ({
  serviceIdentity: {
    services: [
      {
        id: "billing-api",
        certificate: [`x5t#S256:${BILLING}`, `x5t#S256:${NEXT}`],
        forwardsClientIp: true,
        ...(exempt ? { exempt } : {}),
      },
      { id: "reports", verifier: VERIFIER },
    ],
  },
  lists: [
    { id: "egress", ip: "203.0.113.200", action: "block" },
    { id: "user", ip: "198.51.100.7", action: "block" },
  ],
});

function decide(given: SecurityPolicy, facts: RequestFacts): Decision {
  const decision = createSecurity({ policy: given, secret: SECRET }).evaluate(
    facts,
  );
  if (decision instanceof Promise) throw new Error("expected a decision");
  return decision;
}

/** A call from the egress address, with a certificate and headers. */
function call(
  thumbprint: string | undefined,
  headers: Record<string, string> = {},
): RequestFacts {
  return requestFacts(new Request("http://app.test/charge", { headers }), {
    peer: "203.0.113.200",
    ...(thumbprint === undefined ? {} : { certificateThumbprint: thumbprint }),
  });
}

describe("a service recognised by its client certificate", () => {
  it("is exempt from the lists by default, with its own hit", () => {
    const decision = decide(policy(), call(BILLING));
    expect(decision.action).toBe("allow");
    expect(decision.hits).toEqual([
      {
        layer: "L2",
        rule: "service:billing-api",
        action: "allow",
        reason: "verified service identity (client certificate)",
      },
    ]);
    expect(decision.subject).toEqual({ service: "billing-api" });
  });

  it("accepts the second certificate of a rotation", () => {
    expect(decide(policy(), call(NEXT)).subject.service).toBe("billing-api");
  });

  it("exempts only as configured: without `lists`, the forwarded end user's block applies", () => {
    const forwarded = { "x-service-client-ip": "198.51.100.7" };
    const decision = decide(policy(["bans"]), call(BILLING, forwarded));
    expect(decision.subject).toEqual({
      address: "198.51.100.7",
      ip: "198.51.100.7",
      service: "billing-api",
    });
    expect(decision.action).toBe("block");
    expect(decision.hits.map((hit) => hit.rule)).toEqual([
      "service:billing-api",
      "user",
    ]);
    // Negative control: exempt from the lists by default.
    expect(decide(policy(), call(BILLING, forwarded)).action).toBe("allow");
  });

  it("negative control: no certificate, or one that matches nothing, is not that service", () => {
    for (const facts of [call(undefined), call(STRANGER)]) {
      const decision = decide(policy(), facts);
      expect(decision.action).toBe("block");
      expect(decision.subject.service).toBeUndefined();
      // A certificate that names no service is not an offence.
      expect(decision.hits.map((hit) => hit.action)).toEqual(["block"]);
    }
  });

  it("negative control: a policy naming no certificate ignores the fact", () => {
    const decision = decide(
      {
        serviceIdentity: { services: [{ id: "reports", verifier: VERIFIER }] },
        lists: [{ ip: "203.0.113.200", action: "block" }],
      },
      call(BILLING),
    );
    expect(decision.action).toBe("block");
  });
});

describe("certificates beside tokens", () => {
  it("the token verifier still works beside a certificate verifier", () => {
    const decision = decide(
      policy(),
      call(undefined, { "x-service-token": TOKEN }),
    );
    expect(decision.action).toBe("allow");
    expect(decision.subject.service).toBe("reports");
    expect(decision.hits[0]?.reason).toBe("verified service identity");
  });

  it("a service with both is recognised by either", () => {
    const both: SecurityPolicy = {
      serviceIdentity: {
        services: [
          {
            id: "billing-api",
            verifier: VERIFIER,
            certificate: [`x5t#S256:${BILLING}`],
          },
        ],
      },
    };
    expect(decide(both, call(BILLING)).subject.service).toBe("billing-api");
    expect(
      decide(both, call(undefined, { "x-service-token": TOKEN })).subject
        .service,
    ).toBe("billing-api");
    // Negative control: neither credential.
    expect(decide(both, call(STRANGER)).subject.service).toBeUndefined();
  });

  it("a matching certificate decides, and the token is not read", () => {
    const decision = decide(
      policy(),
      call(BILLING, { "x-service-token": "a-wrong-token" }),
    );
    expect(decision.subject.service).toBe("billing-api");
    expect(decision.hits.map((hit) => hit.rule)).toEqual([
      "service:billing-api",
    ]);
    // Negative control: without the certificate the wrong token is logged.
    expect(
      decide(policy(), call(undefined, { "x-service-token": "a-wrong-token" }))
        .hits[0]?.reason,
    ).toBe("invalid service token");
  });

  it("a policy of certificates alone never reads the token header", () => {
    const only: SecurityPolicy = {
      serviceIdentity: {
        services: [{ id: "billing-api", certificate: [`x5t#S256:${BILLING}`] }],
      },
    };
    expect(
      decide(only, call(undefined, { "x-service-token": "anything" })).hits,
    ).toEqual([]);
  });

  it("explain() says how the service was recognised", async () => {
    const security = createSecurity({ policy: policy(), secret: SECRET });
    const explained = await security.explain(call(BILLING));
    expect(explained.steps).toContainEqual({
      layer: "L2",
      check: "service-identity",
      rule: "service:billing-api",
      outcome: 'verified as service "billing-api" by its client certificate',
    });
    const unknown = await security.explain(call(STRANGER));
    expect(unknown.steps).toContainEqual({
      layer: "L2",
      check: "service-identity",
      rule: "service-identity",
      outcome: "the client certificate matched no service",
    });
  });
});

describe("the policy's certificate entries", () => {
  /** The issues of a policy whose one service has `service`'s members. */
  const issuesOf = (service: Record<string, unknown>) =>
    validatePolicy({
      serviceIdentity: { services: [{ id: "billing-api", ...service }] },
    });

  it("takes x5t#S256 thumbprints", () => {
    expect(issuesOf({ certificate: [`x5t#S256:${BILLING}`] })).toEqual([]);
    expect(() =>
      compilePolicy({
        serviceIdentity: {
          services: [{ id: "a", certificate: [`x5t#S256:${BILLING}`] }],
        },
      }),
    ).not.toThrow();
  });

  it("refuses another form, and says how to write it", () => {
    const hex = createHash("sha256").update("billing").digest("hex");
    const issues = issuesOf({ certificate: [hex] });
    expect(issues).toHaveLength(1);
    expect(issues[0]?.path).toEqual([
      "serviceIdentity",
      "services",
      0,
      "certificate",
      0,
    ]);
    expect(issues[0]?.message).toContain(
      `write it as ${JSON.stringify(`x5t#S256:${BILLING}`)}`,
    );
    // The bare thumbprint, a lower-case prefix, a non-canonical last character, a SHA-1.
    for (const bad of [
      BILLING,
      `x5t#s256:${BILLING}`,
      `x5t#S256:${BILLING.slice(0, 42)}B`,
      `x5t#S256:${"a".repeat(40)}`,
      42,
    ]) {
      expect(issuesOf({ certificate: [bad] }), String(bad)).toHaveLength(1);
    }
    expect(() =>
      compilePolicy({
        serviceIdentity: {
          services: [{ id: "a", certificate: [BILLING] }],
        },
      }),
    ).toThrow(SecurityPolicyError);
  });

  it("refuses an empty list, more than 4, a non-list, and a service with neither credential", () => {
    expect(issuesOf({ certificate: [] })).toHaveLength(1);
    expect(
      issuesOf({
        certificate: Array.from({ length: 5 }).fill(`x5t#S256:${BILLING}`),
      }),
    ).toHaveLength(1);
    expect(issuesOf({ certificate: `x5t#S256:${BILLING}` })).toHaveLength(1);
    const neither = issuesOf({});
    expect(neither.map((issue) => issue.path.at(-1))).toEqual(["verifier"]);
    // Negative control: either alone is enough.
    expect(issuesOf({ verifier: VERIFIER })).toEqual([]);
  });

  it("refuses one certificate naming two services", () => {
    const issues = validatePolicy({
      serviceIdentity: {
        services: [
          { id: "a", certificate: [`x5t#S256:${BILLING}`] },
          { id: "b", certificate: [`x5t#S256:${NEXT}`, `x5t#S256:${BILLING}`] },
        ],
      },
    });
    expect(issues.map((issue) => issue.path)).toEqual([
      ["serviceIdentity", "services", 1, "certificate", 1],
    ]);
  });
});
