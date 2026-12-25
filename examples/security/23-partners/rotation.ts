/**
 * Rotating a partner's credentials without a gap: the new and the old
 * both work for an overlap of 1, 7 or 30 days, then only the new one.
 *
 * ```bash
 * bun 23-partners/rotation.ts
 * ```
 *
 * - `rotateCredentials(list, next, overlapDays, now)` adds `next`, drops
 *   what already ended, and ends every other credential `overlapDays`
 *   after `now`. Revoking is leaving a credential out of the list.
 * - The same call rotates a client secret, a signing key, an assertion key
 *   or a certificate. Each credential keeps its key id, so the handler
 *   (`partnerOf(req).keyId`) and the analytics can tell which one a call
 *   used, and when an old one was last seen.
 * - A changed client is written with a higher `revision`, and applies on
 *   the next call: the gateway keeps each compiled client by id and
 *   revision.
 * - The rotation started 2 days ago with a 1-day overlap stands for one
 *   whose overlap has run out: no clock is faked.
 * - With the store-backed registry (`partnerRegistry`), the control
 *   plane's `POST /partners/clients/:id/secrets` does this, shows the new
 *   secret once, and writes it audited.
 */
import type { PartnerClient } from "@bunnery/security/partners";
import {
  issueClientSecret,
  rotateCredentials,
} from "@bunnery/security/partners";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { call, ed25519, gateway, token } from "./helpers/gateway";

title("rotating a partner's secret and signing key");

const DAY = 86_400_000;
const oldKey = await ed25519();
const newKey = await ed25519();
const oldSecret = issueClientSecret({ keyId: "cs-2025" });
const newSecret = issueClientSecret({ keyId: "cs-2026" });

/** The credentials before any rotation, and the new signing key. */
const SECRETS = [oldSecret.credential];
const KEYS = [{ keyId: "k-2025", jwk: oldKey.jwk }];
const NEW_KEY = { keyId: "k-2026", jwk: newKey.jwk };

const client: PartnerClient = {
  id: "acme-orders",
  active: true,
  revision: 1,
  clientAuth: { method: "client_secret", secrets: SECRETS },
  requestSigning: { alg: "ed25519", keys: KEYS },
  tokenBinding: { mode: "none" },
  ipAllowlist: [],
};
const g = gateway([client]);

/** A token with `secret`, and a call signed with `key` under `keyId`: the two statuses. */
async function tryWith(secret: string, key: CryptoKeyPair, keyId: string) {
  const issued = await token(g, "acme-orders", { secret });
  const access =
    typeof issued.body.access_token === "string"
      ? issued.body.access_token
      : "none";
  const used = await call(g, {
    token: access,
    sign: { alg: "ed25519", key: key.privateKey, keyId },
  });
  return {
    token: issued.status,
    call: used.status,
    keyId: used.body.keyId ?? used.code,
  };
}

/* ------------------------------------------------------------------ */
step("before: the old secret and key");
checkEqual("work", await tryWith(oldSecret.secret, oldKey.pair, "k-2025"), {
  token: 200,
  call: 200,
  keyId: "k-2025",
});

/* ------------------------------------------------------------------ */
step("rotate both, with 7 days of overlap");
const now = Date.now();
const rotated: PartnerClient = {
  ...client,
  revision: 2,
  clientAuth: {
    method: "client_secret",
    secrets: rotateCredentials(SECRETS, newSecret.credential, 7, now),
  },
  requestSigning: {
    alg: "ed25519",
    keys: rotateCredentials(KEYS, NEW_KEY, 7, now),
  },
};
g.clients.set(rotated.id, rotated);
show(
  "the signing keys now",
  rotated.requestSigning.alg === "ed25519"
    ? rotated.requestSigning.keys.map((key) => ({
        keyId: key.keyId,
        ends:
          key.notAfter === undefined
            ? "never"
            : `in ${Math.round((key.notAfter - now) / DAY)} days`,
      }))
    : [],
);
checkEqual(
  "the old ones still work",
  await tryWith(oldSecret.secret, oldKey.pair, "k-2025"),
  {
    token: 200,
    call: 200,
    keyId: "k-2025",
  },
);
checkEqual(
  "and the new ones",
  await tryWith(newSecret.secret, newKey.pair, "k-2026"),
  {
    token: 200,
    call: 200,
    keyId: "k-2026",
  },
);

/* ------------------------------------------------------------------ */
step("an overlap that has run out: rotated 2 days ago, for 1 day");
const ago = now - 2 * DAY;
const ended: PartnerClient = {
  ...client,
  revision: 3,
  clientAuth: {
    method: "client_secret",
    secrets: rotateCredentials(SECRETS, newSecret.credential, 1, ago),
  },
  requestSigning: {
    alg: "ed25519",
    keys: rotateCredentials(KEYS, NEW_KEY, 1, ago),
  },
};
g.clients.set(ended.id, ended);
const old = await token(g, "acme-orders", { secret: oldSecret.secret });
checkEqual("the old secret: no token", old.status, 401);
const fresh = String(
  (await token(g, "acme-orders", { secret: newSecret.secret })).body
    .access_token,
);
checkEqual(
  "a call signed with the old key: refused",
  (
    await call(g, {
      token: fresh,
      sign: { alg: "ed25519", key: oldKey.pair.privateKey, keyId: "k-2025" },
    })
  ).code,
  "signature-unknown-key",
);
checkEqual(
  "the new ones work",
  await tryWith(newSecret.secret, newKey.pair, "k-2026"),
  {
    token: 200,
    call: 200,
    keyId: "k-2026",
  },
);

/* ------------------------------------------------------------------ */
step("a rotation that ended is dropped by the next one");
const third = issueClientSecret({ keyId: "cs-2027" });
const endedSecrets = rotateCredentials(SECRETS, newSecret.credential, 1, ago);
const next = rotateCredentials(endedSecrets, third.credential, 30, now);
checkEqual(
  "the ended secret left out, the others kept",
  next.map((secret) => secret.keyId),
  ["cs-2026", "cs-2027"],
);

summary();
