/**
 * `verifyRequestSignature()`: each refusal, in the order the checks run,
 * with a signed request that passes as the control, and the RFC 9421
 * vectors through it.
 */
import type { KeyObject } from "node:crypto";
import type { SignRequestOptions } from "../../lib";
import { describe, expect, it } from "bun:test";
import { signRequest } from "../../lib";
import { verifyRequestSignature } from "../../lib/server";
import {
  rfcEd25519Private,
  rfcEd25519Public,
  rfcSecret,
  rfcSecretKey,
} from "../fixtures/keys";
import { B2, testRequest } from "../fixtures/rfc9421";

const NOW = 1_700_000_000_000;
const URL_ = "https://api.example.com/orders?page=2";
const BODY = new TextEncoder().encode('{"id":1}');

/** A signed POST, its headers editable. */
async function signed(
  options: Partial<SignRequestOptions> = {},
): Promise<{ headers: Headers; body: Uint8Array }> {
  const request = await signRequest(
    new Request(URL_, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: BODY,
    }),
    {
      alg: "ed25519",
      key: await rfcEd25519Private(),
      keyId: "k1",
      nonce: "nonce-1",
      now: NOW,
      ...options,
    } as SignRequestOptions,
  );
  return { headers: new Headers(request.headers), body: BODY };
}

const keys = (id: string): KeyObject | undefined =>
  id === "k1" ? rfcEd25519Public() : undefined;

/** Verifies `message` at {@link NOW} with the test keys. */
function check(
  message: {
    headers: Headers;
    body?: Uint8Array;
    method?: string;
    url?: string;
  },
  options: Partial<Parameters<typeof verifyRequestSignature>[1]> = {},
) {
  return verifyRequestSignature(
    {
      method: message.method ?? "POST",
      url: message.url ?? URL_,
      headers: message.headers,
      body: message.body,
    },
    { alg: "ed25519", keys, now: NOW, ...options },
  );
}

describe("verifyRequestSignature", () => {
  it("accepts a signed request and answers its key, nonce and how long to keep the nonce", async () => {
    const result = check(await signed());
    expect(result).toEqual({
      ok: true,
      keyId: "k1",
      nonce: "nonce-1",
      nonceTtlMs: 600_000,
      code: undefined,
      detail: undefined,
      base: undefined,
    });
    // Ten minutes is the least; a five-minute signature checked at once keeps it for 5:30 past now at most, so still ten.
    const long = check(await signed({ lifetime: 300 }), { skew: 600 });
    expect(long.nonceTtlMs).toBe(900_000);
  });

  it("signature-missing: no fields, or no signature with the tag", async () => {
    expect(check({ headers: new Headers() }).code).toBe("signature-missing");
    const { headers, body } = await signed({ tag: "partner" });
    expect(check({ headers, body }, { tag: "other" }).code).toBe(
      "signature-missing",
    );
    expect(check({ headers, body }, { tag: "partner" }).ok).toBe(true);
  });

  it("signature-malformed: unparsable, too long, too many, two with no tag, a label without a signature", async () => {
    const good = await signed();
    const variants: [string, string][] = [
      ["signature-input", "sig1=(@method)"],
      ["signature", "sig1=notbytes"],
      ["signature-input", `sig1=("@method");created=1;x="${"a".repeat(8200)}"`],
      ["signature-input", "a=(),b=(),c=(),d=(),e=()"],
    ];
    for (const [name, value] of variants) {
      const headers = new Headers(good.headers);
      headers.set(name, value);
      expect(check({ headers, body: BODY }).code, value.slice(0, 40)).toBe(
        "signature-malformed",
      );
    }
    const two = new Headers(good.headers);
    two.append("signature-input", 'other=("@method");created=1');
    expect(check({ headers: two, body: BODY }).detail).toBe(
      "several signatures and no tag to choose",
    );
    const unmatched = new Headers(good.headers);
    unmatched.set("signature", "other=:AAAA:");
    expect(check({ headers: unmatched, body: BODY }).detail).toBe(
      'Signature has no member labelled "sig1"',
    );
  });

  it("signature-components: the defaults, a body's, and the ones asked for", async () => {
    const { headers } = await signRequest(new Request(URL_), {
      alg: "ed25519",
      key: await rfcEd25519Private(),
      keyId: "k1",
      now: NOW,
    });
    // Signed without a body, then sent with one: content-digest and content-type are missing.
    const result = check({ headers, body: BODY });
    expect(result.code).toBe("signature-components");
    expect(result.detail).toBe(
      'the signature must cover "content-digest", "content-type"',
    );
    expect(check({ headers, method: "GET" }).ok).toBe(true);
    expect(
      check({ headers, method: "GET" }, { components: ["authorization"] })
        .detail,
    ).toBe('the signature must cover "authorization"');
  });

  it("signature-algorithm: an alg parameter that is not the one expected", async () => {
    const { headers, body } = await signed();
    headers.set(
      "signature-input",
      (headers.get("signature-input") as string).replace(
        ";keyid",
        ';alg="hmac-sha256";keyid',
      ),
    );
    expect(check({ headers, body }).code).toBe("signature-algorithm");
  });

  it("signature-malformed: a required parameter missing, or a nonce over 128 characters", async () => {
    for (const [from, to] of [
      [/;nonce="[^"]*"/, ""],
      [/;expires=\d+/, ""],
      [/;keyid="[^"]*"/, ""],
      [/;nonce="[^"]*"/, `;nonce="${"n".repeat(129)}"`],
    ] as const) {
      const { headers, body } = await signed();
      headers.set(
        "signature-input",
        (headers.get("signature-input") as string).replace(from, to),
      );
      expect(check({ headers, body }).code, String(from)).toBe(
        "signature-malformed",
      );
    }
  });

  it("signature-window: too long, from the future, expired; the skew at each end", async () => {
    const sig = await signed({ lifetime: 60 });
    expect(check(sig, { now: NOW + 90_000 }).ok).toBe(true);
    expect(check(sig, { now: NOW + 91_000 }).code).toBe("signature-window");
    expect(check(sig, { now: NOW - 30_000 }).ok).toBe(true);
    expect(check(sig, { now: NOW - 31_000 }).code).toBe("signature-window");
    expect(check(sig, { maxLifetime: 59 }).code).toBe("signature-window");
  });

  it("signature-unknown-key: an unknown key id, or a key of the wrong kind", async () => {
    const sig = await signed();
    expect(check(sig, { keys: () => undefined }).code).toBe(
      "signature-unknown-key",
    );
    expect(check(sig, { keys: () => rfcSecretKey() }).code).toBe(
      "signature-unknown-key",
    );
    // No alg parameter was sent, so the expected one is not contradicted: the key decides.
    expect(
      check(sig, { alg: "hmac-sha256", keys: () => rfcEd25519Public() }).code,
    ).toBe("signature-unknown-key");
  });

  it("signature-invalid: another key, a changed method or URL, with the server's base to compare", async () => {
    const sig = await signed();
    const other = check({ ...sig, url: "https://internal:8080/orders?page=2" });
    expect(other.code).toBe("signature-invalid");
    expect(other.base?.split("\n")[1]).toBe(
      '"@target-uri": https://internal:8080/orders?page=2',
    );
    expect(check({ ...sig, method: "PUT" }).code).toBe("signature-invalid");
  });

  it("signature-digest: a body changed after signing; checked after the signature", async () => {
    const sig = await signed();
    expect(
      check({ ...sig, body: new TextEncoder().encode('{"id":2}') }).code,
    ).toBe("signature-digest");
    // A forged signature is refused before the body is read.
    const forged = new Headers(sig.headers);
    forged.set("signature", `sig1=:${"A".repeat(86)}==:`);
    expect(check({ headers: forged, body: new Uint8Array([1]) }).code).toBe(
      "signature-invalid",
    );
  });

  it("verifies hmac-sha256 with the secret's bytes or a secret KeyObject", async () => {
    const sig = await signed({ alg: "hmac-sha256", key: rfcSecret() });
    expect(check(sig, { alg: "hmac-sha256", keys: () => rfcSecret() }).ok).toBe(
      true,
    );
    expect(
      check(sig, { alg: "hmac-sha256", keys: () => rfcSecretKey() }).ok,
    ).toBe(true);
    expect(
      check(sig, { alg: "hmac-sha256", keys: () => new Uint8Array(32) }).code,
    ).toBe("signature-invalid");
  });

  it("refuses RFC 9421's B.2.6 vector for what this profile requires (@target-uri), never as invalid", () => {
    const request = testRequest();
    const headers = new Headers(request.headers);
    headers.set("signature-input", B2.b26.input);
    headers.set("signature", B2.b26.signature);
    const result = verifyRequestSignature(
      { method: request.method, url: request.url, headers },
      {
        alg: "ed25519",
        keys: () => rfcEd25519Public(),
        now: 1_618_884_473_000,
      },
    );
    expect(result.code).toBe("signature-components");
    expect(result.detail).toBe('the signature must cover "@target-uri"');
  });

  it("throws only for wrong options", () => {
    const headers = new Headers();
    expect(() =>
      verifyRequestSignature(
        { method: "GET", url: URL_, headers },
        { alg: "rsa" as never, keys },
      ),
    ).toThrow(TypeError);
    expect(() =>
      verifyRequestSignature(
        { method: "GET", url: URL_, headers },
        { alg: "ed25519", keys: undefined as never },
      ),
    ).toThrow(TypeError);
    expect(() =>
      verifyRequestSignature(
        { method: "GET", url: URL_, headers },
        { alg: "ed25519", keys, skew: -1 },
      ),
    ).toThrow(TypeError);
  });
});
