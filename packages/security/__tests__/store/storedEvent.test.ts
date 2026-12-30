import { describe, expect, it } from "bun:test";
import type { JsonValue } from "@bunnery/contract";
import { isStoredEvent } from "../../lib/store/analytics";

const EVENT = {
  id: "ev_1",
  at: 1_700_000_000_000,
  service: "checkout",
  action: "block",
  rule: "per-ip",
  rules: ["per-ip", "bad-asn"],
  dryRun: false,
  route: "POST /pay",
  subjects: { ip: "203.0.113.7", user: "u_1" },
  country: "NG",
  asn: 64_500,
  latencyMs: 1.5,
  sampleRate: 0.5,
  score: 3,
  status: 429,
  sample: { headers: { host: "example.com" } },
};

describe("isStoredEvent", () => {
  it("accepts an event read back as JSON, with every member or only the required ones", () => {
    expect(isStoredEvent(EVENT)).toBe(true);
    expect(
      isStoredEvent({ id: "ev_2", at: 0, service: "s", action: "allow" }),
    ).toBe(true);
  });

  it("refuses what is not an event; negative controls: each member of the wrong type", () => {
    const wrong: [string, JsonValue][] = [
      ["a list", [EVENT]],
      ["null", null],
      ["text", "ev_1"],
      ["id as null", { ...EVENT, id: null }],
      ["at as text", { ...EVENT, at: "now" }],
      ["no service", { id: "ev_1", at: 0, action: "block" }],
      ["action as a number", { ...EVENT, action: 1 }],
      ["rule as a number", { ...EVENT, rule: 1 }],
      ["rules with a number", { ...EVENT, rules: ["a", 1] }],
      ["rules as text", { ...EVENT, rules: "a" }],
      ["dryRun as text", { ...EVENT, dryRun: "yes" }],
      ["subjects as a list", { ...EVENT, subjects: ["203.0.113.7"] }],
      ["an unknown subject", { ...EVENT, subjects: { device: "d_1" } }],
      ["a subject as a number", { ...EVENT, subjects: { ip: 7 } }],
      ["status as text", { ...EVENT, status: "429" }],
      ["asn as text", { ...EVENT, asn: "64500" }],
      ["latencyMs as text", { ...EVENT, latencyMs: "1" }],
      ["sampleRate as text", { ...EVENT, sampleRate: "0.5" }],
      ["score as text", { ...EVENT, score: "3" }],
      ["route as a number", { ...EVENT, route: 1 }],
      ["country as a number", { ...EVENT, country: 1 }],
    ];
    for (const [what, value] of wrong) {
      expect(isStoredEvent(value), what).toBe(false);
    }
  });
});
