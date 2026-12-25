/**
 * Partner clients kept in a security store (`partnerRegistry`): written
 * compare-and-set, their HMAC secrets sealed, and what happens when a sealed
 * secret no longer opens.
 *
 * ```bash
 * bun 23-partners/registry.ts
 * ```
 *
 * - **Writes are compare-and-set**: `put(client, { ifRevision, by, reason })`
 *   writes only over the stored revision (`null` for a new client) and
 *   answers `{ ok, revision }`; a stale one is `{ ok: false }` with the
 *   revision as it is now. `remove(id, ifRevision)` deletes one, and
 *   `putSettings()`/`settings()` keep the deployment's options.
 * - **HMAC signing secrets are sealed** by a store built with
 *   `sealedFields()`: the file never holds them.
 * - **A sealed secret that no longer opens** (its sealing key left the ring)
 *   is a credential that is never live: a call signed with it is refused as
 *   `signature-unknown-key`, and the client's other settings still apply.
 *   It is logged once as an error naming the client and key id (with
 *   `warning: "partners.sealed-unreadable"`), never a value;
 *   `registry.unreadable()` lists it; and given the engine, the registry
 *   raises the warning there, in `status().warnings`, which an agent's
 *   heartbeat carries to the control plane. Issuing a new secret recovers.
 * - The store is a temporary SQLite file, deleted at the end; the sealing
 *   keys are fixed bytes, for the example only.
 */
import { Database } from "bun:sqlite";
import { Buffer } from "node:buffer";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestLogger } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import type { PartnerClient } from "@bunnery/security/partners";
import { issueClientSecret, partnerRegistry } from "@bunnery/security/partners";
import { sealedFields } from "@bunnery/security/sealing";
import { sqliteStore } from "@bunnery/security/store";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { call, gateway, token } from "./helpers/gateway";

title("partner clients in a store: compare-and-set, sealed, recovered");

/** The sealing key the store was set up with, and the one after it was lost. */
const FIRST_KEY = { id: "2026-11", key: new Uint8Array(32).fill(4) };
const NEW_KEY = { id: "2026-12", key: new Uint8Array(32).fill(6) };

const work = mkdtempSync(join(tmpdir(), "bun-security-example-registry-"));
const path = join(work, "security.sqlite");
const login = issueClientSecret({ keyId: "cs-ledger" });
const signing = crypto.getRandomValues(new Uint8Array(32));
const signingText = Buffer.from(signing).toString("base64url");

const ledger: Omit<PartnerClient, "revision"> = {
  id: "acme-ledger",
  active: true,
  clientAuth: { method: "client_secret", secrets: [login.credential] },
  requestSigning: {
    alg: "hmac-sha256",
    secrets: [{ keyId: "hs-2026", secret: signing }],
  },
  tokenBinding: { mode: "none" },
  ipAllowlist: [],
};
const change = (ifRevision: number | null, reason: string) => ({
  ifRevision,
  by: "ops@example.com",
  reason,
});

/** A registry over the store file, sealing with `keys`. */
async function open(keys: readonly (typeof FIRST_KEY)[]) {
  const store = sqliteStore({ path, codec: sealedFields({ keys: [...keys] }) });
  await store.connect();
  const engine = createSecurity({
    secret: "an-example-fleet-secret-of-32-bytes!!",
    policy: { service: "partner-api" },
    logger: () => {},
  });
  const { logger, events } = createTestLogger();
  const registry = partnerRegistry({ store, security: engine, logger });
  const close = async () => {
    registry.close();
    engine.close();
    await store.close();
  };
  return { registry, engine, events, close };
}

/** A token as acme-ledger, then a call signed with `secret`: the call's status and code. */
async function signedCall(
  lookup: (id: string) => Promise<PartnerClient | undefined>,
  secret: Uint8Array,
) {
  const g = gateway(lookup);
  const issued = await token(g, "acme-ledger", { secret: login.secret });
  const access =
    typeof issued.body.access_token === "string"
      ? issued.body.access_token
      : "none";
  const used = await call(g, {
    token: access,
    sign: { alg: "hmac-sha256", key: secret, keyId: "hs-2026" },
  });
  return { token: issued.status, call: used.status, code: used.code };
}

try {
  let opened = await open([FIRST_KEY]);

  /* ---------------------------------------------------------------- */
  step("put, compare-and-set");
  const written = await opened.registry.put(ledger, change(null, "onboarding"));
  checkEqual("a new client: ok, revision 1", written, {
    ok: true,
    revision: 1,
  });
  const twice = await opened.registry.put(ledger, change(null, "onboarding"));
  checkEqual(
    "written again as new: refused, with the revision as it is now",
    twice,
    { ok: false, revision: 1 },
  );
  const read = await opened.registry.clients("acme-ledger");
  checkEqual(
    "read back: its revision and signing key id",
    [
      read?.revision,
      read?.requestSigning?.alg === "hmac-sha256"
        ? read.requestSigning.secrets.map((secret) => secret.keyId)
        : [],
    ],
    [1, ["hs-2026"]],
  );
  const settings = {
    publicOrigin: "https://api.example.com",
    proxies: ["10.0.0.0/8"],
  };
  await opened.registry.putSettings(settings, change(null, "gateway"));
  checkEqual(
    "settings kept beside the clients",
    await opened.registry.settings(),
    settings,
  );
  const db = new Database(path, { readonly: true });
  const fileText = JSON.stringify(
    db.query("SELECT * FROM bun_security_docs").all(),
  );
  db.close();
  check(
    "the HMAC secret is sealed: not in the file",
    !fileText.includes(signingText),
  );
  checkEqual(
    "a call signed with it passes",
    await signedCall(opened.registry.clients, signing),
    { token: 200, call: 200, code: undefined },
  );
  await opened.close();

  /* ---------------------------------------------------------------- */
  step("the sealing key is lost: the secret never opens again");
  opened = await open([NEW_KEY]);
  const lost = await opened.registry.clients("acme-ledger");
  checkEqual(
    "the client is still read: active, its login secret kept",
    [lost?.id, lost?.active, lost?.clientAuth.method],
    ["acme-ledger", true, "client_secret"],
  );
  const refused = await signedCall(opened.registry.clients, signing);
  show("a call signed with the lost secret", refused);
  checkEqual(
    "the token still issues; the call is refused as signature-unknown-key",
    refused,
    { token: 200, call: 401, code: "signature-unknown-key" },
  );
  const unreadable = opened.registry.unreadable();
  show("registry.unreadable()", unreadable);
  checkEqual(
    "listed: the client, the key id, why, and the sealing key it needs",
    unreadable.map(({ clientId, keyId, reason, sealingKeyId }) => ({
      clientId,
      keyId,
      reason,
      sealingKeyId,
    })),
    [
      {
        clientId: "acme-ledger",
        keyId: "hs-2026",
        reason: "unknown-key",
        sealingKeyId: "2026-11",
      },
    ],
  );
  const logged = opened.events.filter(
    (event) => event.fields?.warning === "partners.sealed-unreadable",
  );
  checkEqual(
    "logged once, as an error",
    logged.map((event) => event.level),
    ["error"],
  );
  check(
    "naming the client and key id, never a value",
    logged[0]?.message.includes("acme-ledger") === true &&
      logged[0].message.includes("hs-2026") &&
      !JSON.stringify(opened.events).includes(signingText),
    logged,
  );
  const warnings = opened.engine.status().warnings;
  show("the engine's warnings", warnings);
  check(
    "the engine carries the warning, for the heartbeat",
    warnings.some((warning) => warning.kind === "partners.sealed-unreadable"),
    warnings,
  );

  /* ---------------------------------------------------------------- */
  step("recovery: a new secret, at the revision read");
  const replacement = crypto.getRandomValues(new Uint8Array(32));
  const recovered = await opened.registry.put(
    {
      ...ledger,
      requestSigning: {
        alg: "hmac-sha256",
        secrets: [{ keyId: "hs-2027", secret: replacement }],
      },
    },
    change(
      typeof lost?.revision === "number" ? lost.revision : null,
      "the sealing key was lost",
    ),
  );
  checkEqual("written at its revision", recovered, { ok: true, revision: 2 });
  const fresh = gateway(opened.registry.clients);
  const issued = await token(fresh, "acme-ledger", { secret: login.secret });
  const access =
    typeof issued.body.access_token === "string"
      ? issued.body.access_token
      : "none";
  const signedAgain = await call(fresh, {
    token: access,
    sign: { alg: "hmac-sha256", key: replacement, keyId: "hs-2027" },
  });
  checkEqual(
    "a call signed with the new secret passes",
    signedAgain.status,
    200,
  );
  checkEqual(
    "and nothing is unreadable any more",
    opened.registry.unreadable(),
    [],
  );

  /* ---------------------------------------------------------------- */
  step("remove, compare-and-set");
  checkEqual(
    "at a stale revision: refused",
    await opened.registry.remove("acme-ledger", 1),
    false,
  );
  checkEqual(
    "at its revision: removed, and gone",
    [
      await opened.registry.remove("acme-ledger", 2),
      await opened.registry.clients("acme-ledger"),
    ],
    [true, undefined],
  );
  await opened.close();
} finally {
  rmSync(work, { recursive: true, force: true });
}

summary();
