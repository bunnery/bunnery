/**
 * Open alerts and acknowledging them: `GET /alerts/open` keeps an alert
 * that came and went until somebody acknowledges it, and
 * `POST /alerts/open/:id/acknowledge` does, audited with its reason. On a
 * fake clock, through the adapter's `fetch()`.
 *
 * ```bash
 * bun 22-alerts/acknowledge.ts
 * ```
 *
 * - **Listed while open, and once closed until acknowledged**, so an alert
 *   that came and went between two looks is still seen. Each item has its
 *   `id`, `closedAt` once closed, and `acknowledgedAt` and `acknowledgedBy`
 *   once acknowledged.
 * - **Acknowledging needs `alerts:acknowledge`** (the built-in operator
 *   role and up); here the host's own `authorize` grants it to alice only.
 * - **An acknowledged alert that is still open stays listed** until it
 *   closes; a closed one acknowledged is gone. A closed alert that fires
 *   again opens anew, with a new id.
 * - Each acknowledgement is audited as `alert.acknowledge`, with its reason.
 */
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import { alertRulePreset, createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { check, checkEqual, summary } from "../shared/check";
import { fakeClock } from "../shared/facts";
import { show, step, title } from "../shared/console";

title("open alerts: listed until acknowledged");

const MINUTE = 60_000;
const clock = fakeClock();
const store = memoryStore({ now: clock.now });
const api = createSecurityApi({
  store,
  authenticate: (req) => {
    const id = req.request.headers.get("x-op");
    return id === null ? null : { id };
  },
  // The host's permissions: everyone reads, only alice acknowledges.
  authorize: (operator, permission) =>
    permission !== "alerts:acknowledge" || operator.id === "alice",
  allowWithoutStepUp: true,
  signing: {
    keyId: "sk_example",
    privateKey: generateKeyPairSync("ed25519").privateKey,
  },
  audit: {
    signing: {
      keyId: "ak_example",
      privateKey: generateKeyPairSync("ed25519").privateKey,
    },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "fleet-keying-secret-for-the-example-0123456789" },
  // The example runs the rules itself.
  alerts: { timers: false },
  now: clock.now,
  logger: () => {},
});
const app = new BunHttpAdapter(0, { logger: () => {} });
app.use(api.basePath, api.router);
const alerts = api.alerts!;

/** An open alert as `GET /alerts/open` lists it. */
interface OpenAlert {
  /** Its id. */
  readonly id: string;
  /** When it closed, once it has. */
  readonly closedAt?: number;
  /** When it was acknowledged, once it has been. */
  readonly acknowledgedAt?: number;
  /** Who acknowledged it. */
  readonly acknowledgedBy?: string;
}

/** `op`'s call: the status and the parsed body. */
async function call(op: string, method: string, route: string, body?: unknown) {
  const response = await app.fetch(`${api.basePath}${route}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-bun-security-csrf": "1",
      "x-op": op,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: (text === "" ? {} : JSON.parse(text)) as Record<string, unknown>,
  };
}

/** The open alerts. */
const open = async () =>
  ((await call("bob", "GET", "/alerts/open")).body.items ?? []) as OpenAlert[];

/** The agents report the rule `no-sqlmap` hitting `value` times a minute ago. */
const hits = (value: number) =>
  store.addCounters!([
    {
      service: "checkout",
      at: clock.now() - MINUTE,
      metric: "rules",
      dims: { rule: "no-sqlmap", action: "ban", dryRun: "false" },
      value,
    },
  ]);

const { id: _id, ...preset } = alertRulePreset("ruleTripped", {
  id: "tripped",
  scope: "global",
  channels: [],
});
checkEqual(
  "the ruleTripped preset saved",
  (
    await call("alice", "PUT", "/alerts/rules/tripped", {
      ...preset,
      revision: null,
    })
  ).status,
  201,
);

/* ------------------------------------------------------------------ */
step("an alert that came and went between two looks");

await hits(6);
checkEqual("raised", (await alerts.evaluate()).raised, 1);
const raised = await open();
show("open", raised);
const first = raised[0]?.id ?? "";
checkEqual(
  "listed, not closed",
  [raised.length, raised[0]?.closedAt],
  [1, undefined],
);

// An hour and more later the hits have left the rule's window.
clock.advance(61 * MINUTE);
await alerts.evaluate();
const closed = await open();
show("open, an hour on", closed);
check(
  "closed, and still listed until acknowledged",
  closed.length === 1 &&
    closed[0]?.id === first &&
    typeof closed[0]?.closedAt === "number",
  closed,
);

/* ------------------------------------------------------------------ */
step("acknowledging: alerts:acknowledge, audited with its reason");

const refused = await call("bob", "POST", `/alerts/open/${first}/acknowledge`, {
  reason: "seen",
});
checkEqual("bob may not: 403", refused.status, 403);
const acked = await call("alice", "POST", `/alerts/open/${first}/acknowledge`, {
  reason: "a scanner, already banned",
});
checkEqual("alice may", acked.status < 300, true);
checkEqual("a closed alert acknowledged is no longer listed", await open(), []);

/* ------------------------------------------------------------------ */
step("it fires again: a new alert, acknowledged while open");

await hits(6);
await alerts.evaluate();
const again = await open();
check("a new id", again.length === 1 && again[0]?.id !== first, again);
const second = again[0]?.id ?? "";
await call("alice", "POST", `/alerts/open/${second}/acknowledge`, {});
const stillOpen = await open();
show("open, acknowledged", stillOpen);
checkEqual(
  "still listed while open, with who acknowledged it and when",
  [
    stillOpen[0]?.id,
    stillOpen[0]?.acknowledgedBy,
    stillOpen[0]?.acknowledgedAt,
  ],
  [second, "alice", clock.now()],
);

/* ------------------------------------------------------------------ */
step("the audit log");

const audit = await call("alice", "GET", "/audit?direction=asc&limit=200");
const acks = (
  audit.body.items as {
    action: string;
    phase: string;
    entry: { reason?: string };
  }[]
).filter(
  (entry) => entry.action === "alert.acknowledge" && entry.phase === "intent",
);
show(
  "alert.acknowledge intents",
  acks.map((entry) => entry.entry.reason ?? null),
);
checkEqual(
  "two acknowledgements, the first with its reason (the intent carries it)",
  acks.map((entry) => entry.entry.reason ?? null),
  ["a scanner, already banned", null],
);

api.close();
summary();
