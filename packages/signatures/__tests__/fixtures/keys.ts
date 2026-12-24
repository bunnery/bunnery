/** Keys for the signing and verifying tests, made fresh per run, in JWK or WebCrypto form. */
import type { KeyObject } from "node:crypto";
import { createPublicKey, createSecretKey } from "node:crypto";
import { fromBase64 } from "../../lib/bytes";
import { ED25519_JWK, SHARED_SECRET_BASE64 } from "./rfc9421";

/** RFC 9421 B.1.4's Ed25519 key, private, for WebCrypto. */
export async function rfcEd25519Private(): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "jwk",
    ED25519_JWK,
    { name: "Ed25519" },
    false,
    ["sign"],
  );
}

/** RFC 9421 B.1.4's Ed25519 key, public, for `node:crypto`. */
export function rfcEd25519Public(): KeyObject {
  return createPublicKey({
    key: { kty: "OKP", crv: "Ed25519", x: ED25519_JWK.x },
    format: "jwk",
  });
}

/** RFC 9421 B.1.5's shared secret's bytes. */
export function rfcSecret(): Uint8Array {
  return fromBase64(SHARED_SECRET_BASE64) as Uint8Array;
}

/** The same secret as a `node:crypto` secret key. */
export function rfcSecretKey(): KeyObject {
  return createSecretKey(rfcSecret());
}

/** A fresh non-extractable key pair of `kind`, with its public half as a `KeyObject`. */
export async function freshPair(
  kind: "Ed25519" | "P-256",
): Promise<{ pair: CryptoKeyPair; publicKey: KeyObject }> {
  const usages: ("sign" | "verify")[] = ["sign", "verify"];
  const pair = (
    kind === "Ed25519"
      ? await crypto.subtle.generateKey({ name: "Ed25519" }, false, usages)
      : await crypto.subtle.generateKey(
          { name: "ECDSA", namedCurve: "P-256" },
          false,
          usages,
        )
  ) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return {
    pair,
    publicKey: createPublicKey({ key: jwk as never, format: "jwk" }),
  };
}
