/**
 * The Sessions screen refuses exactly what the API refuses (idle-timeout
 * plan §9.4, the UI standard's "match the API's own rules"): each draft in a
 * table goes through the screen's `checkDraft` and through a real
 * `createSecurityApi()`'s `PUT /session-policy`, and the two must agree,
 * with and without a server ceiling. The browser's duration grammar
 * (`app/security/session/duration.ts`) is held to bun-common's
 * `parseDuration`, which the API reads the setting with.
 */
import type { SessionDraft } from "../../../app/security/screens/sessions/sessionForm";
import { afterAll, describe, expect, it } from "bun:test";
import { parseDuration as serverParse } from "@kingsleyweb/bun-common";
import {
  checkDraft,
  policyOf,
} from "../../../app/security/screens/sessions/sessionForm";
import {
  durationWords,
  parseDuration,
} from "../../../app/security/session/duration";
import { closeSecurityApis, memorySecurityApi } from "./helpers";

afterAll(closeSecurityApis);

/** A valid draft, changed by `patch`. */
function draft(patch: Partial<SessionDraft> = {}): SessionDraft {
  return {
    enabled: true,
    timeout: "15m",
    warnBefore: "1m",
    activity: ["pointer", "keyboard", "navigation", "write"],
    onExpire: "logout",
    unlockWith: "password",
    ...patch,
  };
}

/** Drafts on both sides of every rule the API checks. */
const DRAFTS: readonly [string, SessionDraft][] = [
  ["the default, on", draft()],
  ["off", draft({ enabled: false })],
  ["1m exactly", draft({ timeout: "1m", warnBefore: "30s" })],
  ["under 1m", draft({ timeout: "59s", warnBefore: "10s" })],
  ["24h exactly", draft({ timeout: "24h" })],
  ["over 24h", draft({ timeout: "24h 1s" })],
  ["two units", draft({ timeout: "1h 30m" })],
  ["long units", draft({ timeout: "2 hours", warnBefore: "2 minutes" })],
  ["no unit", draft({ timeout: "15" })],
  ["an unknown unit", draft({ timeout: "15 parsecs" })],
  ["words after", draft({ timeout: "15m please" })],
  ["empty", draft({ timeout: "" })],
  ["one character", draft({ warnBefore: "m" })],
  ["21 characters", draft({ timeout: "1h 1m 1s 1ms 1ms 10ms" })],
  ["warn 10s exactly", draft({ warnBefore: "10s" })],
  ["warn under 10s", draft({ warnBefore: "9s" })],
  ["warn half exactly", draft({ timeout: "10m", warnBefore: "5m" })],
  ["warn over half", draft({ timeout: "10m", warnBefore: "5m 1s" })],
  ["no activity", draft({ activity: [] })],
  ["one activity", draft({ activity: ["write"] })],
  [
    "every activity",
    draft({
      activity: [
        "pointer",
        "keyboard",
        "scroll",
        "navigation",
        "read",
        "write",
      ],
    }),
  ],
  ["unlock with both", draft({ unlockWith: "password+totp" })],
];

/** A real API whose operator has a session, with the host's `end` hook, and `maxIdle` when given. */
async function api(maxIdle?: string) {
  return await memorySecurityApi({
    authenticate: () => ({ id: "op", sessionId: "s1" }),
    sessions: {
      end: async () => {},
      ...(maxIdle === undefined ? {} : { maxIdle }),
    },
  });
}

/** Whether the API saves `body`. */
async function apiAccepts(
  security: Awaited<ReturnType<typeof api>>,
  body: SessionDraft,
): Promise<{ ok: boolean; status: number; detail: string }> {
  const read = await security.router.fetch("/session-policy");
  const { revision } = (await read.json()) as { revision: number | null };
  const response = await security.router.fetch("/session-policy", {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      "x-bun-security-csrf": "1",
    },
    // The text as typed: the screen trims, and the API's schema bounds the length.
    body: JSON.stringify({
      policy: {
        ...policyOf(body),
        timeout: body.timeout,
        warnBefore: body.warnBefore,
      },
      revision,
    }),
  });
  const text = await response.text();
  return {
    ok: response.status === 200,
    status: response.status,
    detail: text,
  };
}

describe("the Sessions screen's checks are the API's", () => {
  for (const ceiling of [undefined, "15m"] as const) {
    it(`agree on every draft${ceiling === undefined ? "" : `, under a ${ceiling} ceiling`}`, async () => {
      const security = await api(ceiling);
      const disagreements: string[] = [];
      const drafts: [string, SessionDraft][] = [
        ...DRAFTS,
        ...(ceiling === undefined
          ? []
          : ([
              ["at the ceiling", draft({ timeout: "15m" })],
              ["over the ceiling", draft({ timeout: "16m" })],
              ["off under a ceiling", draft({ enabled: false })],
            ] as [string, SessionDraft][])),
      ];
      for (const [name, each] of drafts) {
        const screen =
          Object.keys(checkDraft(each, ceiling ?? null)).length === 0;
        const answer = await apiAccepts(security, each);
        if (screen !== answer.ok)
          disagreements.push(
            `${name}: screen ${screen ? "accepts" : "refuses"}, API ${answer.status} ${answer.detail.slice(0, 160)}`,
          );
      }
      expect(disagreements).toEqual([]);
    });
  }
});

describe("the browser's durations", () => {
  const INPUTS = [
    "15m",
    "1h 30m",
    "1h30m",
    "90s",
    "2 days",
    "1.5h",
    "500ms",
    "1w",
    "1mo",
    "1y",
    "15",
    "",
    "  ",
    "15 parsecs",
    "15m please",
    "m",
    "-5m",
    "1H",
    "3 Minutes",
  ];

  it("read every input as bun-common's parseDuration does", () => {
    for (const input of INPUTS)
      expect({ input, ms: parseDuration(input) }).toEqual({
        input,
        ms: serverParse(input),
      });
  });

  it("say a length in words", () => {
    expect(durationWords(900_000)).toBe("15 minutes");
    expect(durationWords(5_400_000)).toBe("1 hour 30 minutes");
    expect(durationWords(90_000)).toBe("1 minute 30 seconds");
    expect(durationWords(60_000)).toBe("1 minute");
    expect(durationWords(0)).toBe("0 seconds");
  });
});
