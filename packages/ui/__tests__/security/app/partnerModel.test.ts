/**
 * The Partners screens' checks against the API's own rules: the client
 * form (ids, keys, thumbprints, components, the certificate binding, the
 * allowlist), the body it sends (an edit keeping its credentials and its
 * binding's start), the gateway settings (the origin as the API reads it,
 * the token endpoint, proxies, a custom header), the tool's headers, and
 * each credential's place on the timeline.
 */
import type { PartnerClientDto } from "../../../app/security/screens/partners/partnerModel";
import { describe, expect, it } from "bun:test";
import {
  bodyOf,
  checkClient,
  checkSettings,
  draftOf,
  EMPTY_CLIENT,
  headersOf,
  isOrigin,
  parseJwk,
  pemProblem,
  settingsBodyOf,
  settingsDraftOf,
  stateOf,
  timelineOf,
} from "../../../app/security/screens/partners/partnerModel";

/** An Ed25519 public JWK. */
const JWK = {
  kty: "OKP",
  crv: "Ed25519",
  x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo",
} as const;

/** A whole new client draft. */
const DRAFT = {
  ...EMPTY_CLIENT,
  id: "acme-orders",
  method: "client_secret",
  reason: "Onboarding",
} as const;

describe("the client form's checks", () => {
  it("accepts a whole draft", () => {
    expect(checkClient(DRAFT, undefined)).toEqual({});
  });

  it("refuses what the API refuses", () => {
    const problems = checkClient(
      {
        ...DRAFT,
        id: "has space",
        method: "private_key_jwt",
        assertionJwk: JSON.stringify({ ...JWK, d: "x" }),
        alg: "hmac-sha256",
        tag: "t".repeat(65),
        components: "@authority, Content-Type",
        binding: "certificate",
        allowlist: "203.0.113.0/24\nnot-an-address",
        reason: " ",
      },
      undefined,
    );
    expect(problems).toEqual({
      id: { key: "idInvalid" },
      assertionJwk: { key: "jwkPrivate" },
      tag: { key: "tagInvalid" },
      components: { key: "componentsInvalid" },
      binding: { key: "bindingNeedsCertificate" },
      allowlist: { key: "allowlistInvalid", line: 2 },
      reason: { key: "reasonRequired" },
    });
  });

  it("refuses a whole address family, and more than 16 components", () => {
    expect(
      checkClient({ ...DRAFT, allowlist: "::/0" }, undefined).allowlist,
    ).toEqual({ key: "allowlistWhole", line: 1 });
    expect(
      checkClient(
        {
          ...DRAFT,
          alg: "hmac-sha256",
          components: Array.from({ length: 17 }, (_, i) => `x-${i}`).join(","),
        },
        undefined,
      ).components,
    ).toEqual({ key: "componentsInvalid" });
  });

  it("asks for a thumbprint of 43 base64url characters for a new certificate client", () => {
    const tls = { ...DRAFT, method: "tls_client_auth" } as const;
    expect(
      checkClient({ ...tls, thumbprint: "a".repeat(42) }, undefined),
    ).toEqual({ thumbprint: { key: "thumbprintInvalid" } });
    expect(
      checkClient(
        { ...tls, thumbprint: "a".repeat(43), binding: "certificate" },
        undefined,
      ),
    ).toEqual({});
  });

  it("reads a JWK, and refuses another key type", () => {
    expect(parseJwk(JSON.stringify(JWK))).toEqual(JWK);
    expect(parseJwk(JSON.stringify({ ...JWK, crv: "X25519" }))).toBe("invalid");
    expect(parseJwk("{")).toBe("invalid");
  });
});

describe("a pasted key or certificate", () => {
  const jwk = {
    kty: "OKP",
    crv: "Ed25519",
    x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo",
  };
  const publicPem =
    "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=\n-----END PUBLIC KEY-----";
  const certificate =
    "-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIU\n-----END CERTIFICATE-----";

  it("takes an Ed25519 public JWK or a public key PEM as a key, and a certificate's PEM as a certificate", () => {
    expect(pemProblem("key", JSON.stringify(jwk))).toBeUndefined();
    expect(pemProblem("key", `  ${publicPem}\n`)).toBeUndefined();
    expect(pemProblem("certificate", certificate)).toBeUndefined();
  });

  it("names a private key as private, so it is never sent", () => {
    // RFC 8037's published example private key.
    const privateJwk = {
      ...jwk,
      d: "nWGxne_9WmC6hEr0kuwsxERJxWl7MmkZcDusAxyuf2A",
    };
    expect(pemProblem("key", JSON.stringify(privateJwk))).toBe("private");
    for (const armour of [
      "PRIVATE KEY",
      "EC PRIVATE KEY",
      "ENCRYPTED PRIVATE KEY",
    ]) {
      const pem = `-----BEGIN ${armour}-----\nMC4CAQAw\n-----END ${armour}-----`;
      expect(pemProblem("key", pem), armour).toBe("private");
      expect(pemProblem("certificate", `${certificate}\n${pem}`), armour).toBe(
        "private",
      );
    }
  });

  it("refuses what is neither, and asks for something when empty", () => {
    expect(pemProblem("key", " \n")).toBe("required");
    expect(pemProblem("certificate", "")).toBe("required");
    expect(pemProblem("key", "not a key")).toBe("invalid");
    expect(pemProblem("key", '{"kty":"RSA","n":"x","e":"AQAB"}')).toBe(
      "invalid",
    );
    // A certificate is not a public key, and a public key not a certificate.
    expect(pemProblem("key", certificate)).toBe("invalid");
    expect(pemProblem("certificate", publicPem)).toBe("invalid");
    expect(pemProblem("certificate", "MIIBszCCAVmgAwIBAgIU")).toBe("invalid");
    expect(pemProblem("key", "x".repeat(20_000))).toBe("tooLong");
  });
});

describe("the client form's body", () => {
  it("keeps an edited client's keys and its binding's start", () => {
    const before = {
      id: "acme-signer",
      active: true,
      clientAuth: {
        method: "private_key_jwt",
        keys: [
          {
            keyId: "k1",
            jwk: JWK,
            notAfter: 10,
            lastUsedAt: 5,
            unreadable: true,
          },
        ],
      },
      requestSigning: { alg: "ed25519", keys: [{ keyId: "s1", jwk: JWK }] },
      tokenBinding: { mode: "dpop", since: 77 },
      ipAllowlist: [],
      revision: 4,
    } as unknown as PartnerClientDto;
    const draft = { ...draftOf(before), reason: "Edit" };
    expect(checkClient(draft, before)).toEqual({});
    expect(bodyOf(draft, before)).toEqual({
      client: {
        active: true,
        clientAuth: {
          method: "private_key_jwt",
          keys: [{ keyId: "k1", jwk: JWK, notAfter: 10 }],
        },
        requestSigning: {
          alg: "ed25519",
          keys: [{ keyId: "s1", jwk: JWK }],
        },
        tokenBinding: { mode: "dpop", since: 77 },
        ipAllowlist: [],
      },
      revision: 4,
      reason: "Edit",
    });
    // A changed binding starts afresh.
    expect(
      bodyOf({ ...draft, binding: "none" }, before).client.tokenBinding,
    ).toEqual({ mode: "none" });
  });
});

describe("the gateway settings", () => {
  it("takes an origin as the API reads it", () => {
    expect(isOrigin("https://api.example.com")).toBe(true);
    expect(isOrigin("https://api.example.com:8443")).toBe(true);
    expect(isOrigin("https://api.example.com/")).toBe(true);
    expect(isOrigin("https://api.example.com/v1")).toBe(false);
    expect(isOrigin("https://API.example.com")).toBe(false);
    expect(isOrigin("ftp://api.example.com")).toBe(false);
  });

  it("checks the endpoint, the proxies and a custom header, and builds the body", () => {
    const draft = {
      ...settingsDraftOf({
        publicOrigin: "https://api.example.com",
        revision: null,
      }),
      reason: "Set up",
    };
    expect(checkSettings(draft)).toEqual({});
    expect(
      checkSettings({
        ...draft,
        tokenEndpoint: "https://api.example.com/token?x=1",
        proxies: "10.0.0.0/8\n10.0.0.300",
        source: "header",
        header: "X-Cert",
      }),
    ).toEqual({
      tokenEndpoint: { key: "tokenEndpointInvalid" },
      proxies: { key: "proxiesInvalid", line: 2 },
      header: { key: "headerInvalid" },
    });
    expect(
      settingsBodyOf(
        {
          ...draft,
          publicOrigin: "https://api.example.com/",
          source: "header",
          header: "x-cert",
          headerThumbprint: true,
        },
        null,
      ),
    ).toEqual({
      settings: {
        publicOrigin: "https://api.example.com",
        floor: "production",
        certificate: { from: { header: "x-cert", thumbprint: true } },
      },
      revision: null,
      reason: "Set up",
    });
  });
});

describe("the tool's headers", () => {
  it("reads them by lower-case name, joining repeats, and needs Signature-Input", () => {
    expect(headersOf("Signature-Input: sig1=()\nAccept: a\naccept: b")).toEqual(
      {
        ok: true,
        headers: { "signature-input": "sig1=()", accept: "a, b" },
      },
    );
    expect(headersOf("Accept: a")).toEqual({
      ok: false,
      problem: { key: "headersNoInput" },
    });
    expect(headersOf("Signature-Input: x\nno colon")).toEqual({
      ok: false,
      problem: { key: "headersInvalid", line: 2 },
    });
  });
});

describe("the credential timeline", () => {
  it("places each credential and today, and names its state", () => {
    const now = 100 * 86_400_000;
    const old = { keyId: "old", notAfter: now + 86_400_000, unreadable: false };
    const next = {
      keyId: "next",
      notBefore: now - 86_400_000,
      unreadable: false,
    };
    const later = {
      keyId: "later",
      notBefore: now + 2 * 86_400_000,
      unreadable: false,
    };
    const timeline = timelineOf([old, next, later], now);
    expect(timeline.now).toBeCloseTo(0.5, 2);
    expect(timeline.start).toBe(now - 30 * 86_400_000);
    expect(timeline.end).toBe(now + 30 * 86_400_000);
    expect(timeline.bars.map((bar) => bar.state)).toEqual([
      "live",
      "live",
      "upcoming",
    ]);
    expect(timeline.bars[0]!.from).toBe(0);
    expect(timeline.bars[1]!.open).toBe(true);
    expect(timeline.bars[1]!.to).toBe(1);
    expect(stateOf({ ...old, notAfter: now }, now)).toBe("ended");
    expect(stateOf({ ...old, unreadable: true }, now)).toBe("unreadable");
  });

  it("starts a credential with no start where it is known to be live, not at the window's start", () => {
    const day = 86_400_000;
    const now = 100 * day;
    const timeline = timelineOf(
      [
        // Registered today: the API records no start.
        { keyId: "fresh", unreadable: false },
        // Used ten days ago: live since then at least.
        { keyId: "used", lastUsedAt: now - 10 * day, unreadable: false },
        // Ended five days ago, never seen: nothing shows when it was live.
        { keyId: "gone", notAfter: now - 5 * day, unreadable: false },
        // Used before the window: its known part is cut at the window's start.
        { keyId: "older", lastUsedAt: now - 90 * day, unreadable: false },
        // A start the API records is where its bar starts.
        { keyId: "dated", notBefore: now - 2 * day, unreadable: false },
      ],
      now,
    );
    const at = (time: number) =>
      (time - timeline.start) / (timeline.end - timeline.start);
    const [fresh, used, gone, older, dated] = timeline.bars;
    expect(fresh!.openStart).toBe(true);
    expect(fresh!.from).toBe(0);
    expect(fresh!.knownFrom).toBeCloseTo(timeline.now, 6);
    expect(used!.knownFrom).toBeCloseTo(at(now - 10 * day), 6);
    expect(gone!.knownFrom).toBeCloseTo(gone!.to, 6);
    expect(older!.knownFrom).toBe(0);
    expect(dated!.openStart).toBe(false);
    expect(dated!.from).toBeCloseTo(at(now - 2 * day), 6);
    expect(dated!.knownFrom).toBe(dated!.from);
  });

  it("starts a credential with no notBefore at its registration, cut to the window", () => {
    const day = 86_400_000;
    const now = 100 * day;
    const timeline = timelineOf(
      [
        // Registered five days ago, and used since: the registration counts.
        {
          keyId: "fresh",
          registeredAt: now - 5 * day,
          lastUsedAt: now - day,
          unreadable: false,
        },
        // Registered before the window: cut to its start, not widening it.
        { keyId: "old", registeredAt: now - 400 * day, unreadable: false },
        // A notBefore wins over the registration.
        {
          keyId: "dated",
          notBefore: now + day,
          registeredAt: now - 2 * day,
          unreadable: false,
        },
      ],
      now,
    );
    const at = (time: number) =>
      (time - timeline.start) / (timeline.end - timeline.start);
    expect(timeline.start).toBe(now - 30 * day);
    const [fresh, old, dated] = timeline.bars;
    expect(fresh!.openStart).toBe(false);
    expect(fresh!.from).toBeCloseTo(at(now - 5 * day), 6);
    expect(fresh!.knownFrom).toBe(fresh!.from);
    expect(old!.from).toBe(0);
    expect(old!.openStart).toBe(false);
    expect(dated!.from).toBeCloseTo(at(now + day), 6);
  });
});
