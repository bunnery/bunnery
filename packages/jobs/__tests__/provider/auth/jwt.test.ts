import { describe, expect, it } from "bun:test";
import { Buffer } from "node:buffer";
import {
  createPrivateKey,
  createPublicKey,
  sign as nodeSign,
  verify as nodeVerify,
} from "node:crypto";
import {
  base64url,
  importRsaPrivateKey,
  signJwtRs256,
  signRs256,
} from "../../../lib/provider/auth/jwt";

/**
 * The PEM label of a PKCS #8 private key. The armour lines are built from it
 * at run time, so this file holds no key block: every key here is generated
 * for the run.
 */
const LABEL = "PRIVATE KEY";

/** `body` between the armour lines of `label`. */
function armour(body: string, label = LABEL): string {
  return `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----\n`;
}

/** A fresh RSA key pair, extractable, as a service account's would be. */
function generateRsa(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
}

/** A key pair's private half as a PKCS #8 PEM, the form a Google key file holds. */
async function pemOf(pair: CryptoKeyPair): Promise<string> {
  const der = new Uint8Array(
    await crypto.subtle.exportKey("pkcs8", pair.privateKey),
  );
  return armour(der.toBase64().replace(/.{64}/g, "$&\n").trimEnd());
}

/** Whether `node:crypto`, an implementation independent of WebCrypto's signer, verifies `signature` over `input`. */
async function nodeVerifies(
  pair: CryptoKeyPair,
  input: string,
  signature: string,
): Promise<boolean> {
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return nodeVerify(
    "sha256",
    Buffer.from(input),
    createPublicKey({ key: { kty: "RSA", n: jwk.n, e: jwk.e }, format: "jwk" }),
    Buffer.from(Uint8Array.fromBase64(signature, { alphabet: "base64url" })),
  );
}

/** A signing input shaped like a JWT's: two base64url parts. */
const INPUT = `${base64url(new TextEncoder().encode('{"alg":"RS256","typ":"JWT"}'))}.${base64url(new TextEncoder().encode('{"iss":"joe","exp":1300819380}'))}`;

describe("RS256 signing", () => {
  it("signs from a PEM key exactly as node:crypto does", async () => {
    // RSASSA-PKCS1-v1_5 is deterministic: the same key and input give one
    // signature, so an independent signer must produce the same bytes.
    const pair = await generateRsa();
    const pem = await pemOf(pair);
    const ours = await signRs256(INPUT, await importRsaPrivateKey(pem));
    const theirs = base64url(
      new Uint8Array(
        nodeSign("sha256", Buffer.from(INPUT), createPrivateKey(pem)),
      ),
    );
    expect(ours).toBe(theirs);
    expect(await nodeVerifies(pair, INPUT, ours)).toBe(true);
  });

  it("negative control: another input or another key does not verify", async () => {
    const pair = await generateRsa();
    const other = await generateRsa();
    const key = await importRsaPrivateKey(await pemOf(pair));
    const signature = await signRs256(INPUT, key);
    expect(await nodeVerifies(pair, `${INPUT}.`, signature)).toBe(false);
    expect(await nodeVerifies(other, INPUT, signature)).toBe(false);
    expect(await signRs256(`${INPUT}.`, key)).not.toBe(signature);
  });

  it("signs a JWT whose header is RS256 and JWT, and which verifies", async () => {
    const pair = await generateRsa();
    const key = await importRsaPrivateKey(await pemOf(pair));
    const claims = {
      iss: "jobs@example.iam.gserviceaccount.com",
      iat: 1,
      exp: 3601,
    };
    const token = await signJwtRs256(claims, key);
    const [header, payload, signature] = token.split(".");
    expect(JSON.parse(atob(header ?? ""))).toEqual({
      alg: "RS256",
      typ: "JWT",
    });
    expect(
      JSON.parse(
        new TextDecoder().decode(
          Uint8Array.fromBase64(payload ?? "", { alphabet: "base64url" }),
        ),
      ),
    ).toEqual(claims);
    expect(token).not.toContain("=");
    expect(
      await nodeVerifies(pair, `${header}.${payload}`, signature ?? ""),
    ).toBe(true);
  });

  it("encodes unpadded base64url", () => {
    expect(base64url(new Uint8Array([251, 255, 1]))).toBe("-_8B");
    expect(base64url(new Uint8Array([1]))).toBe("AQ");
  });

  it("refuses a key that is not PKCS #8 PEM, without echoing it", async () => {
    const rsa = armour("MIIB", `RSA ${LABEL}`);
    await expect(importRsaPrivateKey(rsa)).rejects.toThrow(
      `The private key is not a PEM-encoded PKCS #8 key (-----BEGIN ${LABEL}-----)`,
    );
    const garbage = armour("AAAA");
    const error = await importRsaPrivateKey(garbage).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(TypeError);
    expect((error as Error).message).toBe(
      "The private key could not be read as an RSA key",
    );
    expect((error as Error).message).not.toContain("AAAA");
  });
});
