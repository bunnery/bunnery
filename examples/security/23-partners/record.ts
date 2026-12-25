/**
 * Recording partner calls: `partnerVerification()`'s `record` callback
 * reading each `PartnerEvent`, a new address noticed, the address memory
 * shared through the engine or kept per process, and a `record` that
 * throws. Each step is asserted.
 *
 * ```bash
 * bun 23-partners/record.ts
 * ```
 *
 * - **`record` gets every refusal** (`partner.refused`, with its `code`
 *   and `status`), **every verified call and every client the token
 *   endpoint authenticated** (`partner.request`, a signed call with its
 *   `keyId`), and **a client's first call from an address it has not used
 *   in 90 days** (`partner.newAddress`), when it is not the client's first
 *   address. A refusal before the client is known names none, so an id a
 *   caller made up is never recorded.
 * - **An IPv6 address is known by its network** (`addressKey`): another
 *   address in the same `/64` is not new.
 * - **With `security`**, the engine's shared store remembers the
 *   addresses, so a fleet learns each once; **without it**, each process
 *   remembers its own.
 * - **A `record` that throws** is logged and the call goes on.
 */
import { createCache, memoryDriver } from "@bunnery/cache";
import { createTestLogger } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import type {
  PartnerClient,
  PartnerEvent,
  PartnerVerificationOptions,
} from "@bunnery/security/partners";
import { issueClientSecret } from "@bunnery/security/partners";
import { cacheStore } from "@bunnery/security/stores";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import { call, ed25519, gateway, token } from "./helpers/gateway";
import type { Gateway } from "./helpers/gateway";

title("recording partner calls: events, new addresses, the address memory");

const signing = await ed25519();
const login = issueClientSecret();
const CLIENT: PartnerClient = {
  id: "acme-orders",
  partner: "Acme",
  active: true,
  revision: 1,
  clientAuth: { method: "client_secret", secrets: [login.credential] },
  requestSigning: {
    alg: "ed25519",
    keys: [{ keyId: "orders-2026", jwk: signing.jwk }],
  },
  tokenBinding: { mode: "none" },
  ipAllowlist: [],
};
const sign = {
  alg: "ed25519",
  key: signing.pair.privateKey,
  keyId: "orders-2026",
} as const;

/** A gateway recording into `events`, its token, and a signed call from `address`. */
async function recorded(
  events: PartnerEvent[],
  more: Pick<PartnerVerificationOptions, "security"> = {},
) {
  const g = gateway([CLIENT], {
    record: (event) => events.push(event),
    ...more,
  });
  const bearer = String(
    (await token(g, "acme-orders", { secret: login.secret })).body.access_token,
  );
  const from = (address: string) => call(g, { token: bearer, sign, address });
  return { g, bearer, from };
}

/** The events of `type`. */
const of = (events: PartnerEvent[], type: PartnerEvent["type"]) =>
  events.filter((event) => event.type === type);

/* ------------------------------------------------------------------ */
step("what record is given");

const events: PartnerEvent[] = [];
const one = await recorded(events);
const tokenEvent = events[0];
checkEqual(
  "the token endpoint's authentication: a partner.request",
  [
    tokenEvent?.type,
    tokenEvent?.endpoint,
    tokenEvent?.client,
    tokenEvent?.partner,
  ],
  ["partner.request", "token", "acme-orders", "Acme"],
);
await call(one.g, {
  token: one.bearer,
  sign,
  path: "/partner/orders?status=open",
  address: "203.0.113.9",
});
const verified = events.at(-1);
show("a verified call", verified);
checkEqual(
  "a signed call: partner.request with its keyId, the path without its query",
  [
    verified?.type,
    verified?.endpoint,
    verified?.keyId,
    verified?.method,
    verified?.path,
  ],
  ["partner.request", "requests", "orders-2026", "GET", "/partner/orders"],
);
const unsigned = await call(one.g, { token: one.bearer });
const refused = events.at(-1);
checkEqual(
  "an unsigned call: partner.refused with its code and status",
  [
    unsigned.status,
    refused?.type,
    refused?.code,
    refused?.status,
    refused?.client,
  ],
  [401, "partner.refused", "signature-missing", 401, "acme-orders"],
);
await token(one.g, "made-up-client", { secret: "not-a-real-secret" });
const unknown = events.at(-1);
checkEqual(
  "an unknown client at the token endpoint: refused, and no client named",
  [unknown?.type, unknown?.endpoint, unknown?.client],
  ["partner.refused", "token", undefined],
);

/* ------------------------------------------------------------------ */
step("a new address, and an IPv6 address by its network");

checkEqual(
  "the first address is not new",
  of(events, "partner.newAddress").length,
  0,
);
await one.from("198.51.100.20");
await waitFor(
  "a partner.newAddress",
  () => of(events, "partner.newAddress").length === 1,
);
const fresh = of(events, "partner.newAddress")[0];
show("partner.newAddress", fresh);
checkEqual(
  "a second address: partner.newAddress, once",
  [fresh?.client, fresh?.address],
  ["acme-orders", "198.51.100.20"],
);
await one.from("198.51.100.20");
await one.from("2001:db8:1:2::10");
await waitFor(
  "the IPv6 address noticed",
  () => of(events, "partner.newAddress").length === 2,
);
await one.from("2001:db8:1:2::99");
await Bun.sleep(50);
const v6 = of(events, "partner.newAddress");
checkEqual(
  "an IPv6 address is new once per /64, however many hosts in it call",
  [v6.length, v6[1]?.addressKey === events.at(-1)?.addressKey],
  [2, true],
);

/* ------------------------------------------------------------------ */
step("the address memory: per process, or shared through the engine");

/** Two gateways, as two processes: whether the second notices an address the first learned. */
async function twoProcesses(shared: boolean) {
  const driver = memoryDriver();
  const engine = () =>
    createSecurity({
      policy: { service: "partner-api" },
      store: cacheStore(createCache({ driver, logger: () => {} }), {
        namespace: "partner-example",
        logger: () => {},
      }),
      secret: "the-fleet-secret-of-at-least-32-bytes!!",
      logger: () => {},
    });
  const engines = shared ? [engine(), engine()] : [];
  const first: PartnerEvent[] = [];
  const second: PartnerEvent[] = [];
  const a = await recorded(first, shared ? { security: engines[0] } : {});
  const b = await recorded(second, shared ? { security: engines[1] } : {});
  await a.from("203.0.113.9");
  await a.from("198.51.100.20");
  await waitFor(
    "process A noticed it",
    () => of(first, "partner.newAddress").length === 1,
  );
  // Process B: its first call is from an address A learned.
  await b.from("203.0.113.9");
  await b.from("198.51.100.20");
  await Bun.sleep(100);
  for (const security of engines) security.close();
  return of(second, "partner.newAddress").length;
}
checkEqual(
  "without security: process B has its own memory, and 198.51.100.20 is new to it too",
  await twoProcesses(false),
  1,
);
checkEqual(
  "with security on one shared store: the fleet learned it once",
  await twoProcesses(true),
  0,
);

/* ------------------------------------------------------------------ */
step("a record that throws: logged, and the call goes on");

const broken: Gateway = gateway([CLIENT], {
  record: () => {
    throw new Error("the recorder is broken");
  },
});
const { logger, events: logged } = createTestLogger();
broken.app.setLogger(logger);
const brokenToken = String(
  (await token(broken, "acme-orders", { secret: login.secret })).body
    .access_token,
);
const went = await call(broken, { token: brokenToken, sign });
checkEqual("the call went on", went.status, 200);
show(
  "the log",
  logged.map((event) => `${event.level}: ${event.message}`),
);
check(
  "the error was logged",
  logged.some(
    (event) =>
      event.level === "error" && event.message.includes("record threw"),
  ),
  logged,
);

summary();
