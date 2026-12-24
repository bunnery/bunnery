// Probe 20: Ed25519 on node:crypto (generate, sign, verify, JWK export and
// import), and RFC 7638 JWK thumbprints checked against three published
// values: RFC 7638 §3.1 (RSA), RFC 9449 §6.1 (the P-256 key of its DPoP
// examples) and the RFC 9421 B.1.4 Ed25519 test key (PEM against JWK).
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";

const b64u = (b: Uint8Array) => (b as any).toBase64({ alphabet: "base64url", omitPadding: true }) as string;

/** RFC 7638: the required members only, in lexicographic order, no whitespace. */
function jwkThumbprint(jwk: Record<string, string>): string {
  const members: Record<string, string[]> = { RSA: ["e", "kty", "n"], EC: ["crv", "kty", "x", "y"], OKP: ["crv", "kty", "x"] };
  const names = members[jwk.kty];
  if (names === undefined) throw new Error(`no members for kty ${jwk.kty}`);
  const json = "{" + names.map((n) => `${JSON.stringify(n)}:${JSON.stringify(jwk[n])}`).join(",") + "}";
  return b64u(createHash("sha256").update(json).digest());
}

// 1. Generate, sign, verify.
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const msg = Buffer.from("signature base");
const sig = sign(null, msg, privateKey);
console.log("ed25519 signature bytes:", sig.length, " verifies:", verify(null, msg, publicKey, sig), " tampered verifies:", verify(null, Buffer.from("signature basE"), publicKey, sig));

// 2. JWK export and import round trip.
const pubJwk = publicKey.export({ format: "jwk" }) as Record<string, string>;
const privJwk = privateKey.export({ format: "jwk" }) as Record<string, string>;
console.log("public JWK members:", Object.keys(pubJwk).sort().join(","), " private JWK members:", Object.keys(privJwk).sort().join(","));
const reimported = createPublicKey({ key: pubJwk, format: "jwk" });
console.log("re-imported public key verifies:", verify(null, msg, reimported, sig));
let refusedPrivateAsPublic = "no error";
try {
  // A JWK with "d" given where a public key is expected: does createPublicKey accept it (deriving the public half)?
  createPublicKey({ key: privJwk, format: "jwk" });
  refusedPrivateAsPublic = "accepted (derives the public half: a DPoP verifier must refuse a jwk with d itself)";
} catch (e) {
  refusedPrivateAsPublic = `threw ${(e as Error).message}`;
}
console.log("createPublicKey(private JWK):", refusedPrivateAsPublic);
console.log("thumbprint of the generated key (43 chars):", jwkThumbprint(pubJwk).length);

// 3. RFC 7638 §3.1: the RSA example. Expected NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs
const rsa = {
  kty: "RSA",
  n: "0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbfAAtVT86zwu1RK7aPFFxuhDR1L6tSoc_BJECPebWKRXjBZCiFV4n3oknjhMstn64tZ_2W-5JsGY4Hc5n9yBXArwl93lqt7_RN5w6Cf0h4QyQ5v-65YGjQR0_FDW2QvzqY368QQMicAtaSqzs8KJZgnYb9c7d0zgdAZHzu6qMQvRL5hajrn1n91CbOpbISD08qNLyrdkt-bFTWhAI4vMQFh6WeZu0fM4lFd2NcRwr3XPksINHaQ-G_xBniIqbw0Ls1jF44-csFCur-kEgU8awapJzKnqDKgw",
  e: "AQAB",
  alg: "RS256",
  kid: "2011-04-29",
};
const rsaT = jwkThumbprint(rsa);
console.log("RFC 7638 §3.1 RSA thumbprint:", rsaT, rsaT === "NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs" ? "MATCHES the RFC" : "DIFFERS");

// 4. RFC 9449 §6.1: cnf.jkt of the DPoP examples' P-256 key. Expected 0ZcOCORZNYy-DWpqq30jZyJGHTN0d2HglBV3uiguA4I
const dpopKey = { kty: "EC", crv: "P-256", x: "l8tFrhx-34tV3hRICRDY9zCkDlpBhF42UQUfWVAWBFs", y: "9VE4jf_Ok_o64zbTTlcuNJajHmt6v9TDVrU0CdvGRDA" };
const jkt = jwkThumbprint(dpopKey);
console.log("RFC 9449 §6.1 jkt:", jkt, jkt === "0ZcOCORZNYy-DWpqq30jZyJGHTN0d2HglBV3uiguA4I" ? "MATCHES the RFC" : "DIFFERS");
// The order of members in the input must not matter (negative control: a naive JSON.stringify of the input does).
const naive = b64u(createHash("sha256").update(JSON.stringify(dpopKey)).digest());
console.log("negative control, JSON.stringify of the input as given:", naive, naive === jkt ? "(same: control failed)" : "(differs, as it must)");

// 5. RFC 9421 B.1.4: the Ed25519 test key, PEM and JWK forms are one key.
const edPem = createPublicKey("-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAJrQLj5P/89iXES9+vFgrIy29clF9CC/oPPsw3c5D0bs=\n-----END PUBLIC KEY-----\n");
const edJwk = edPem.export({ format: "jwk" }) as Record<string, string>;
console.log("RFC 9421 B.1.4 PEM -> JWK x:", edJwk.x, edJwk.x === "JrQLj5P_89iXES9-vFgrIy29clF9CC_oPPsw3c5D0bs" ? "MATCHES the RFC's JWK" : "DIFFERS");
const edPriv = createPrivateKey({ key: { kty: "OKP", crv: "Ed25519", d: "n4Ni-HpISpVObnQMW0wOhCKROaIKqKtW_2ZYb2p9KcU", x: "JrQLj5P_89iXES9-vFgrIy29clF9CC_oPPsw3c5D0bs" }, format: "jwk" });
console.log("RFC 9421 B.1.4 private JWK imports, signs, PEM public verifies:", verify(null, msg, edPem, sign(null, msg, edPriv)));
console.log("RFC 9421 B.1.4 key thumbprint (a possible public key id):", jwkThumbprint(edJwk));

// 6. Rough cost: Ed25519 sign and verify on node:crypto.
const N = 5000;
let t = performance.now();
for (let i = 0; i < N; i++) sign(null, msg, privateKey);
const signUs = ((performance.now() - t) * 1000) / N;
t = performance.now();
for (let i = 0; i < N; i++) verify(null, msg, publicKey, sig);
const verifyUs = ((performance.now() - t) * 1000) / N;
t = performance.now();
for (let i = 0; i < N; i++) createPublicKey({ key: pubJwk, format: "jwk" });
const importUs = ((performance.now() - t) * 1000) / N;
console.log(`rough, ${N} iterations: sign ~${signUs.toFixed(1)} µs, verify ~${verifyUs.toFixed(1)} µs, createPublicKey(jwk) ~${importUs.toFixed(1)} µs`);
