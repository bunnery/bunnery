/**
 * `signRequest()`: what it adds to a request, checked by an independent
 * reading (the base rebuilt from the fields it wrote, the signature checked
 * with `node:crypto`) and by `verifyRequestSignature()`, and what it
 * refuses.
 */
import { Buffer } from "node:buffer";
import { createHmac, verify } from "node:crypto";
import { describe, expect, it } from "bun:test";
import {
  contentDigest,
  parseSignatureInput,
  signatureBase,
  signRequest,
} from "../lib";
import { parseDictionary } from "../lib/structured";
import { verifyRequestSignature } from "../lib/server";
import {
  rfcEd25519Private,
  rfcEd25519Public,
  rfcSecret,
} from "./fixtures/keys";

const NOW = 1_700_000_000_000;
const URL_ = "https://api.example.com/orders?page=2&sort=asc";

/** A JSON POST to {@link URL_}. */
function post(body = '{"id":1}'): Request {
  return new Request(URL_, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
}

/** The signature's bytes from a `Signature` field. */
function signatureOf(field: string, label = "sig1"): Uint8Array {
  const member = parseDictionary(field, 4)?.get(label);
  if (member === undefined || !("value" in member))
    throw new Error("no signature");
  return member.value as Uint8Array;
}

describe("signRequest", () => {
  it("signs with ed25519: the defaults, a Content-Digest, and a base that node:crypto verifies", async () => {
    const signed = await signRequest(post(), {
      alg: "ed25519",
      key: await rfcEd25519Private(),
      keyId: "k1",
      tag: "partner",
      nonce: "n-1",
      now: NOW,
    });
    expect(signed.headers.get("content-digest")).toBe(
      await contentDigest('{"id":1}'),
    );
    const input = parseSignatureInput(
      signed.headers.get("signature-input") as string,
    )?.get("sig1");
    expect(input?.components).toEqual([
      "@method",
      "@target-uri",
      "content-digest",
      "content-type",
    ]);
    expect(input?.value).toBe(
      '("@method" "@target-uri" "content-digest" "content-type");created=1700000000;expires=1700000060;nonce="n-1";keyid="k1";tag="partner"',
    );
    const base = signatureBase(signed, input as never);
    expect(base.split("\n")[1]).toBe(`"@target-uri": ${URL_}`);
    const ok = verify(
      null,
      Buffer.from(base),
      rfcEd25519Public(),
      signatureOf(signed.headers.get("signature") as string),
    );
    expect(ok).toBe(true);
    // The body is still there to send.
    expect(await signed.text()).toBe('{"id":1}');
  });

  it("signs with hmac-sha256 over the base itself", async () => {
    const signed = await signRequest(post(), {
      alg: "hmac-sha256",
      key: rfcSecret(),
      keyId: "s1",
      now: NOW,
    });
    const input = parseSignatureInput(
      signed.headers.get("signature-input") as string,
    )?.get("sig1");
    const expected = createHmac("sha256", rfcSecret())
      .update(signatureBase(signed, input as never))
      .digest();
    expect(signatureOf(signed.headers.get("signature") as string)).toEqual(
      new Uint8Array(expected),
    );
  });

  it("is accepted by verifyRequestSignature, and a change on the way is not", async () => {
    const signed = await signRequest(post(), {
      alg: "ed25519",
      key: await rfcEd25519Private(),
      keyId: "k1",
      now: NOW,
    });
    const body = new Uint8Array(await signed.clone().arrayBuffer());
    const keys = (id: string) => (id === "k1" ? rfcEd25519Public() : undefined);
    const result = verifyRequestSignature(
      { method: "POST", url: URL_, headers: signed.headers, body },
      { alg: "ed25519", keys, now: NOW },
    );
    expect(result.ok).toBe(true);
    expect(result.keyId).toBe("k1");
    // Control: the query re-ordered after signing.
    const reordered = verifyRequestSignature(
      {
        method: "POST",
        url: "https://api.example.com/orders?sort=asc&page=2",
        headers: signed.headers,
        body,
      },
      { alg: "ed25519", keys, now: NOW },
    );
    expect(reordered.code).toBe("signature-invalid");
  });

  it("covers no body fields on a GET, and adds the components asked for", async () => {
    const signed = await signRequest(
      new Request(URL_, { headers: { authorization: "Bearer t" } }),
      {
        alg: "hmac-sha256",
        key: rfcSecret(),
        keyId: "s1",
        components: ["authorization", "@method"],
        lifetime: 300,
        now: NOW,
      },
    );
    expect(signed.headers.has("content-digest")).toBe(false);
    const input = parseSignatureInput(
      signed.headers.get("signature-input") as string,
    )?.get("sig1");
    expect(input?.components).toEqual([
      "@method",
      "@target-uri",
      "authorization",
    ]);
    expect(input?.params.expires).toBe(1_700_000_300);
    expect(input?.params.nonce).toMatch(/^[\w-]{22}$/);
  });

  it("keeps a Content-Digest the request already has, and a second signature under another label", async () => {
    const first = await signRequest(
      new Request(URL_, {
        method: "POST",
        headers: {
          "content-type": "text/plain",
          "content-digest": "sha-512=:AA==:",
        },
        body: "x",
      }),
      { alg: "hmac-sha256", key: rfcSecret(), keyId: "s1", now: NOW },
    );
    expect(first.headers.get("content-digest")).toBe("sha-512=:AA==:");
    const second = await signRequest(first, {
      alg: "hmac-sha256",
      key: rfcSecret(),
      keyId: "s2",
      label: "proxy",
      now: NOW,
    });
    expect([
      ...(parseSignatureInput(
        second.headers.get("signature-input") as string,
      )?.keys() ?? []),
    ]).toEqual(["sig1", "proxy"]);
    await expect(
      signRequest(second, {
        alg: "hmac-sha256",
        key: rfcSecret(),
        keyId: "s3",
        now: NOW,
      }),
    ).rejects.toThrow('already has a signature labelled "sig1"');
  });

  it("refuses what it cannot sign", async () => {
    const key = await rfcEd25519Private();
    const secret = rfcSecret();
    const cases: [Request, Parameters<typeof signRequest>[1], string][] = [
      [
        post(),
        { alg: "ed25519", key: secret, keyId: "k" },
        "an ed25519 key must be",
      ],
      [
        post(),
        { alg: "hmac-sha256", key, keyId: "k" },
        "an hmac-sha256 key must be",
      ],
      [
        post(),
        { alg: "hmac-sha256", key: secret.slice(0, 31), keyId: "k" },
        "at least 32 bytes, not 31",
      ],
      [
        post(),
        { alg: "rsa" as never, key, keyId: "k" },
        'alg must be "ed25519" or "hmac-sha256"',
      ],
      [post(), { alg: "ed25519", key, keyId: "" }, "keyId must be"],
      [
        post(),
        { alg: "ed25519", key, keyId: "k", lifetime: 301 },
        "from 1 to 300, not 301",
      ],
      [
        post(),
        { alg: "ed25519", key, keyId: "k", label: "Sig" },
        "label must be",
      ],
      [
        post(),
        { alg: "ed25519", key, keyId: "k", components: ["x-missing"] },
        'the field "x-missing" is covered but not in the message',
      ],
      [
        new Request(URL_, { method: "POST", body: new Uint8Array([1]) }),
        { alg: "ed25519", key, keyId: "k" },
        "needs a Content-Type",
      ],
    ];
    for (const [request, options, message] of cases)
      await expect(signRequest(request, options), message).rejects.toThrow(
        message,
      );
  });

  it("reads the time once and signs with created now", async () => {
    const before = Math.floor(Date.now() / 1000);
    const signed = await signRequest(new Request(URL_), {
      alg: "hmac-sha256",
      key: rfcSecret(),
      keyId: "s1",
    });
    const created = parseSignatureInput(
      signed.headers.get("signature-input") as string,
    )?.get("sig1")?.params.created as number;
    expect(created).toBeGreaterThanOrEqual(before);
    expect(created).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
  });
});
