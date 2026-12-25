/**
 * The rules a partner client keeps: each refused with the smallest policy
 * that breaks it, the coherent client accepted, and the floor apart.
 */
import { describe, expect, it } from "bun:test";
import { belowFloor, validatePartnerClient } from "../../lib/partners/validate";
import { partnerClientSchema } from "../../lib/partners/index";
import type { PartnerClient } from "../../lib/partners/index";
import {
  client,
  HMAC_SECRET,
  SIGNING,
  SIGNING_2,
  THUMBPRINT_A,
} from "./fixtures";

const NOW = Date.UTC(2026, 11, 24);
const DAY = 86_400_000;

/** The messages of the issues found in `value`, each with its path. */
function issues(value: unknown): string[] {
  return validatePartnerClient(value, NOW).map(
    (issue) => `${issue.path.join(".")}: ${issue.message}`,
  );
}

/** `overrides` on the coherent client, as an unchecked value. */
const breaking = (overrides: Record<string, unknown>): unknown => ({
  ...client(),
  ...overrides,
});

describe("validatePartnerClient", () => {
  it("accepts a coherent client (the control for every rule below)", () => {
    expect(issues(client())).toEqual([]);
    expect(
      issues(
        client({
          clientAuth: {
            method: "tls_client_auth",
            thumbprints: [{ keyId: "c1", thumbprint: THUMBPRINT_A }],
          },
          requestSigning: {
            alg: "hmac-sha256",
            secrets: [{ keyId: "h1", secret: HMAC_SECRET }],
            tag: "partner",
            components: ["authorization", "@authority"],
          },
          tokenBinding: { mode: "certificate", since: NOW },
          ipAllowlist: ["203.0.113.0/24", "2001:db8::/32", "198.51.100.7"],
        }),
      ),
    ).toEqual([]);
  });

  it("1. certificate binding needs tls_client_auth", () => {
    expect(issues(breaking({ tokenBinding: { mode: "certificate" } }))).toEqual(
      [
        'tokenBinding.mode: binding tokens to the certificate needs clientAuth.method "tls_client_auth": the token endpoint must have seen the certificate',
      ],
    );
  });

  it("2. each method needs a credential", () => {
    expect(
      issues(
        breaking({ clientAuth: { method: "client_secret", secrets: [] } }),
      ),
    ).toEqual(["clientAuth.secrets: needs at least one secret"]);
    expect(
      issues(breaking({ clientAuth: { method: "private_key_jwt", keys: [] } })),
    ).toEqual(["clientAuth.keys: needs at least one key"]);
    expect(
      issues(
        breaking({
          clientAuth: { method: "tls_client_auth", thumbprints: [] },
        }),
      ),
    ).toEqual(["clientAuth.thumbprints: needs at least one thumbprint"]);
    expect(
      issues(breaking({ requestSigning: { alg: "ed25519", keys: [] } })),
    ).toEqual(["requestSigning.keys: needs at least one key"]);
    expect(
      issues(breaking({ requestSigning: { alg: "hmac-sha256", secrets: [] } })),
    ).toEqual(["requestSigning.secrets: needs at least one secret"]);
  });

  it("3. key ids are unique within the client, and of the key id form", () => {
    expect(
      issues(
        breaking({
          clientAuth: {
            method: "private_key_jwt",
            keys: [{ keyId: "k1", jwk: SIGNING_2.jwk }],
          },
        }),
      ),
    ).toEqual([
      'requestSigning.keys.0.keyId: "k1" is already the id of clientAuth.keys[0]: a key id names one credential of the client',
    ]);
    expect(
      issues(
        breaking({
          requestSigning: {
            alg: "ed25519",
            keys: [{ keyId: "has space", jwk: SIGNING.jwk }],
          },
        }),
      ),
    ).toEqual([
      "requestSigning.keys.0.keyId: must be 1 to 64 letters, digits, `_`, `.` or `-`",
    ]);
  });

  it("4. public keys are Ed25519 JWKs without a private member", () => {
    const signing = (jwk: unknown) =>
      issues(
        breaking({
          requestSigning: { alg: "ed25519", keys: [{ keyId: "k1", jwk }] },
        }),
      );
    expect(signing({ ...SIGNING.jwk, d: "secret" })).toEqual([
      "requestSigning.keys.0.jwk: holds a private key (`d`): register the public key alone",
    ]);
    expect(signing({ kty: "EC", crv: "P-256", x: SIGNING.jwk.x })).toEqual([
      'requestSigning.keys.0.jwk: must be an Ed25519 key: `kty` "OKP" and `crv` "Ed25519"',
    ]);
    expect(signing({ ...SIGNING.jwk, x: SIGNING.jwk.x.slice(1) })).toEqual([
      "requestSigning.keys.0.jwk.x: must be the 32-byte public key, base64url (43 characters)",
    ]);
  });

  it("5. HMAC secrets have at least 32 bytes", () => {
    expect(
      issues(
        breaking({
          requestSigning: {
            alg: "hmac-sha256",
            secrets: [{ keyId: "h1", secret: new Uint8Array(31) }],
          },
        }),
      ),
    ).toEqual([
      "requestSigning.secrets.0.secret: must be the secret's bytes, at least 32 of them",
    ]);
  });

  it("6. a key id names one algorithm: the same id under two kinds is refused", () => {
    expect(
      issues(
        breaking({
          clientAuth: {
            method: "client_secret",
            secrets: [{ keyId: "k1", sha256: "0".repeat(64) }],
          },
        }),
      ),
    ).toHaveLength(1);
  });

  it("7. allowlist entries parse, and a whole-family range is refused", () => {
    expect(issues(breaking({ ipAllowlist: ["0.0.0.0/0"] }))).toEqual([
      "ipAllowlist.0: a /0 range covers every address of its family: leave the list empty to allow any address",
    ]);
    expect(issues(breaking({ ipAllowlist: ["::/0"] }))).toHaveLength(1);
    expect(issues(breaking({ ipAllowlist: ["not-an-ip"] }))).toEqual([
      "ipAllowlist.0: must be an address or a range such as 203.0.113.0/24",
    ]);
  });

  it("8. at most 3 credentials of a kind, and an overlap ends within 30 days", () => {
    const key = (keyId: string, notAfter?: number) => ({
      keyId,
      jwk: SIGNING.jwk,
      ...(notAfter === undefined ? {} : { notAfter }),
    });
    expect(
      issues(
        breaking({
          requestSigning: {
            alg: "ed25519",
            keys: [
              key("a", NOW + DAY),
              key("b", NOW + DAY),
              key("c", NOW + DAY),
              key("d"),
            ],
          },
        }),
      ),
    ).toEqual([
      "requestSigning.keys: may hold at most 3 keys, the current one and those it overlaps",
    ]);
    expect(
      issues(
        breaking({
          requestSigning: {
            alg: "ed25519",
            keys: [key("old", NOW + 31 * DAY), key("new")],
          },
        }),
      ),
    ).toEqual([
      "requestSigning.keys.0.notAfter: a credential with a successor must end within 30 days: set its notAfter",
    ]);
    // The controls: 30 days exactly, and a single credential with a far end.
    expect(
      issues(
        breaking({
          requestSigning: {
            alg: "ed25519",
            keys: [key("old", NOW + 30 * DAY), key("new")],
          },
        }),
      ),
    ).toEqual([]);
    expect(
      issues(
        breaking({
          requestSigning: {
            alg: "ed25519",
            keys: [key("only", NOW + 365 * DAY)],
          },
        }),
      ),
    ).toEqual([]);
  });

  it("refuses a window that ends before it starts, and the wrong kinds of value", () => {
    expect(
      issues(
        breaking({
          requestSigning: {
            alg: "ed25519",
            keys: [
              { keyId: "k1", jwk: SIGNING.jwk, notBefore: NOW, notAfter: NOW },
            ],
          },
        }),
      ),
    ).toEqual(["requestSigning.keys.0.notAfter: must be later than notBefore"]);
    expect(issues(null)).toEqual([": a partner client must be an object"]);
    expect(
      issues(
        breaking({
          id: "",
          active: "yes",
          revision: undefined,
          clientAuth: { method: "basic" },
        }),
      ),
    ).toEqual([
      "id: must be the client_id: a non-empty string of at most 256 characters",
      "active: must be true or false",
      "revision: must be a number or a string that changes on every write",
      'clientAuth.method: must be "client_secret", "private_key_jwt" or "tls_client_auth"',
    ]);
    expect(
      issues(
        breaking({
          requestSigning: { alg: "rsa" },
          tokenBinding: { mode: "mtls" },
        }),
      ),
    ).toEqual([
      'requestSigning.alg: must be "off", "hmac-sha256" or "ed25519"',
      'tokenBinding.mode: must be "none", "certificate" or "dpop"',
    ]);
    expect(
      issues(
        breaking({
          requestSigning: {
            alg: "ed25519",
            keys: [{ keyId: "k1", jwk: SIGNING.jwk }],
            components: ["Authorization", "@signature-params"],
          },
        }),
      ),
    ).toHaveLength(2);
  });
});

describe("belowFloor", () => {
  const off = { requestSigning: { alg: "off" as const } };
  it("is true for a client with a secret and nothing else, the allowlist not counting", () => {
    expect(
      belowFloor(client({ ...off, ipAllowlist: ["203.0.113.0/24"] })),
    ).toBe(true);
  });
  it("is false with signing, DPoP or a client certificate (the controls)", () => {
    expect(belowFloor(client())).toBe(false);
    expect(belowFloor(client({ ...off, tokenBinding: { mode: "dpop" } }))).toBe(
      false,
    );
    expect(
      belowFloor(
        client({
          ...off,
          clientAuth: {
            method: "tls_client_auth",
            thumbprints: [{ keyId: "c1", thumbprint: THUMBPRINT_A }],
          },
        }),
      ),
    ).toBe(false);
  });
});

describe("partnerClientSchema", () => {
  it("answers the value for a coherent client and every issue otherwise", () => {
    const good: PartnerClient = client();
    expect(partnerClientSchema["~standard"].validate(good)).toEqual({
      value: good,
    });
    const bad = partnerClientSchema["~standard"].validate(
      breaking({ ipAllowlist: ["0.0.0.0/0"], active: 1 }),
    );
    expect("issues" in bad && bad.issues?.map((issue) => issue.path)).toEqual([
      ["active"],
      ["ipAllowlist", 0],
    ]);
    expect(partnerClientSchema["~standard"].vendor).toBe("bun-security");
  });
});
