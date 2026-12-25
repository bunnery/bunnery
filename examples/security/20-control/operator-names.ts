/**
 * Operators by name, from the host's own directory: `createSecurityApi`'s
 * `operatorNames`, which `POST /operators/lookup` asks for the ids a screen
 * shows (the audit log, approvals, who changed a rule). Run through the
 * adapter's `fetch()`, with no socket.
 *
 * ```bash
 * bun 20-control/operator-names.ts
 * ```
 *
 * - **`operatorNames: { lookup, ttl, max }`**: the lookup is asked once per
 *   request for the ids the cache does not hold, and each answer, a name or
 *   none, is kept for `ttl`. One entry per distinct id comes back, in the
 *   order asked, `null` for an id the directory does not name.
 * - **The caller is named by `authenticate`**, so without `operatorNames`
 *   the route names them alone and `GET /meta` says `operatorNames: false`.
 * - **It needs `operators:read`**: under your own `authorize`, grant it for
 *   names to show.
 * - **A lookup that throws** is logged as one warning with its error and
 *   answers `null` names, cached for nothing, so the next request asks
 *   again: a directory outage shows ids, not a broken screen.
 */
import { generateKeyPairSync } from "node:crypto";
import type { LogEvent } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import type { SecurityApiOptions } from "@bunnery/security/control";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("operatorNames: operators by name from your directory");

/** The host's directory of people, by id. */
const directory: Record<string, string> = {
  alice: "Alice Adeyemi",
  bob: "Bob Ortiz",
};
/** Each time the directory was asked, with the ids. */
const asked: string[][] = [];
/** Whether the directory is down. */
let down = false;
/** The API's clock, moved by hand. */
let clock = Date.parse("2026-12-01T09:00:00Z");
/** The API's warnings. */
const warnings: LogEvent[] = [];

/** What every control plane here shares. */
const common = {
  authenticate: (req) => {
    const id = req.request.headers.get("x-op");
    // The caller's own name comes from here.
    return id === null ? null : { id, name: directory[id] };
  },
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
  bans: { apiKeys: false, users: false },
  now: () => clock,
} satisfies Partial<SecurityApiOptions>;

const app = new BunHttpAdapter(0, { logger: () => {} });

// With a directory, and the host's own permissions: eve may not read names.
const named = createSecurityApi({
  ...common,
  store: memoryStore(),
  authorize: (operator, permission) =>
    operator.id !== "eve" || permission !== "operators:read",
  operatorNames: {
    lookup: (ids) => {
      asked.push([...ids]);
      if (down) throw new Error("the directory is unreachable");
      return Object.fromEntries(
        ids.flatMap((id) =>
          directory[id] === undefined ? [] : [[id, directory[id]]],
        ),
      );
    },
    ttl: "5m",
    max: 1000,
  },
  basePath: "/named-api",
  logger: (event) => {
    if (event.level === "warn") warnings.push(event);
  },
});
app.use(named.basePath, named.router);

// Without one.
const plain = createSecurityApi({
  ...common,
  store: memoryStore(),
  owners: ["alice"],
  basePath: "/plain-api",
  logger: () => {},
});
app.use(plain.basePath, plain.router);

/** `POST <basePath>/operators/lookup` as `op`: the status and `[id, name]` pairs. */
async function lookup(basePath: string, op: string, ids: string[]) {
  const response = await app.fetch(`${basePath}/operators/lookup`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-bun-security-csrf": "1",
      "x-op": op,
    },
    body: JSON.stringify({ ids }),
  });
  const body = (await response.json()) as {
    operators?: { id: string; name: string | null }[];
  };
  return {
    status: response.status,
    names: (body.operators ?? []).map((entry) => [entry.id, entry.name]),
  };
}

/** `GET <basePath>/meta`'s `operatorNames`. */
async function metaOf(basePath: string) {
  const response = await app.fetch(`${basePath}/meta`, {
    headers: { "x-op": "alice" },
  });
  return ((await response.json()) as { operatorNames?: boolean }).operatorNames;
}

/* ------------------------------------------------------------------ */
step("a lookup over your directory, cached for its ttl");

checkEqual("GET /meta: operatorNames true", await metaOf(named.basePath), true);
const firstLookup = await lookup(named.basePath, "alice", [
  "bob",
  "carol",
  "bob",
  "alice",
]);
show("names", firstLookup.names);
checkEqual(
  "one per distinct id, in order; carol unnamed; alice named by authenticate",
  firstLookup.names,
  [
    ["bob", "Bob Ortiz"],
    ["carol", null],
    ["alice", "Alice Adeyemi"],
  ],
);
checkEqual(
  "the directory was asked once, for the ids that are not the caller",
  asked,
  [["bob", "carol"]],
);
await lookup(named.basePath, "alice", ["bob", "carol"]);
checkEqual("asked again within the ttl: from the cache", asked.length, 1);
clock += 6 * 60_000;
await lookup(named.basePath, "alice", ["bob"]);
checkEqual("after the ttl: asked again", asked.at(-1), ["bob"]);

/* ------------------------------------------------------------------ */
step("operators:read under your own authorize");

const eve = await lookup(named.basePath, "eve", ["bob"]);
checkEqual("eve is not granted it: 403", eve.status, 403);

/* ------------------------------------------------------------------ */
step("a lookup that throws: ids shown, a warning, nothing cached");

clock += 6 * 60_000;
down = true;
const outage = await lookup(named.basePath, "alice", ["bob"]);
await lookup(named.basePath, "alice", ["bob"]);
checkEqual("a 200 with null names", outage, {
  status: 200,
  names: [["bob", null]],
});
show(
  "warnings",
  warnings.map((event) => event.message),
);
checkEqual(
  "each failed lookup logged once, with the error",
  warnings.map((event) => event.error?.message),
  ["the directory is unreachable", "the directory is unreachable"],
);
down = false;
const back = await lookup(named.basePath, "alice", ["bob"]);
checkEqual(
  "the directory back: named at once, since the outage cached nothing",
  back.names,
  [["bob", "Bob Ortiz"]],
);

/* ------------------------------------------------------------------ */
step("without operatorNames: the caller alone");

checkEqual(
  "GET /meta: operatorNames false",
  await metaOf(plain.basePath),
  false,
);
const alone = await lookup(plain.basePath, "alice", ["alice", "bob"]);
checkEqual("the caller named, everyone else null", alone.names, [
  ["alice", "Alice Adeyemi"],
  ["bob", null],
]);

named.close();
plain.close();
summary();
