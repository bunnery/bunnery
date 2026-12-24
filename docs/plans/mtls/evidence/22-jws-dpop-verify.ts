// Probe 22: what a DPoP (RFC 9449) or private_key_jwt (RFC 7523) verifier
// needs from Bun: compact JWS verification for ES256 and EdDSA, on WebCrypto
// and on node:crypto, checked against the RFC 9449 examples' own proofs (their
// signatures are real; ES256 is randomised, so only verification can be checked).
// Also: `ath` of the RFC's example access token, `htu` normalisation, and
// rough costs.
import { createHash, createPublicKey, generateKeyPairSync, sign as nodeSign, verify as nodeVerify } from "node:crypto";

const fromB64u = (s: string) => (Uint8Array as any).fromBase64(s, { alphabet: "base64url" }) as Uint8Array;
const b64u = (b: Uint8Array) => (b as any).toBase64({ alphabet: "base64url", omitPadding: true }) as string;
const text = new TextEncoder();

// RFC 9449 Figure 5 (token request) and Figure 13 (protected resource), line wrapping removed (RFC 8792).
const FIG5 =
  "eyJ0eXAiOiJkcG9wK2p3dCIsImFsZyI6IkVTMjU2IiwiandrIjp7Imt0eSI6IkVDIiwieCI6Imw4dEZyaHgtMzR0VjNoUklDUkRZOXpDa0RscEJoRjQyVVFVZldWQVdCRnMiLCJ5IjoiOVZFNGpmX09rX282NHpiVFRsY3VOSmFqSG10NnY5VERWclUwQ2R2R1JEQSIsImNydiI6IlAtMjU2In19.eyJqdGkiOiItQndDM0VTYzZhY2MybFRjIiwiaHRtIjoiUE9TVCIsImh0dSI6Imh0dHBzOi8vc2VydmVyLmV4YW1wbGUuY29tL3Rva2VuIiwiaWF0IjoxNTYyMjYyNjE2fQ.2-GxA6T8lP4vfrg8v-FdWP0A0zdrj8igiMLvqRMUvwnQg4PtFLbdLXiOSsX0x7NVY-FNyJK70nfbV37xRZT3Lg";
const FIG13 =
  "eyJ0eXAiOiJkcG9wK2p3dCIsImFsZyI6IkVTMjU2IiwiandrIjp7Imt0eSI6IkVDIiwieCI6Imw4dEZyaHgtMzR0VjNoUklDUkRZOXpDa0RscEJoRjQyVVFVZldWQVdCRnMiLCJ5IjoiOVZFNGpmX09rX282NHpiVFRsY3VOSmFqSG10NnY5VERWclUwQ2R2R1JEQSIsImNydiI6IlAtMjU2In19.eyJqdGkiOiJlMWozVl9iS2ljOC1MQUVCIiwiaHRtIjoiR0VUIiwiaHR1IjoiaHR0cHM6Ly9yZXNvdXJjZS5leGFtcGxlLm9yZy9wcm90ZWN0ZWRyZXNvdXJjZSIsImlhdCI6MTU2MjI2MjYxOCwiYXRoIjoiZlVIeU8ycjJaM0RaNTNFc05yV0JiMHhXWG9hTnk1OUlpS0NBcWtzbVFFbyJ9.2oW9RP35yRqzhrtNP86L-Ey71EOptxRimPPToA1plemAgR6pxHF8y6-yqyVnmcw6Fy1dqd-jfxSYoMxhAJpLjA";
const FIG13_TOKEN = "Kz~8mXK1EalYznwH-LC-1fBAo.4Ljp~zsPE_NeO.gxU";

function split(jws: string) {
  const [h, p, s] = jws.split(".");
  return {
    header: JSON.parse(new TextDecoder().decode(fromB64u(h!))) as { typ: string; alg: string; jwk: JsonWebKey & Record<string, string> },
    payload: JSON.parse(new TextDecoder().decode(fromB64u(p!))) as Record<string, string | number>,
    signingInput: text.encode(`${h}.${p}`),
    signature: fromB64u(s!),
  };
}

for (const [name, jws] of [["Figure 5 (token request)", FIG5], ["Figure 13 (resource)", FIG13]] as const) {
  const { header, payload, signingInput, signature } = split(jws);
  // WebCrypto: ES256 signatures are raw r||s, which is what JWS uses.
  const key = await crypto.subtle.importKey("jwk", header.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const wc = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, signature, signingInput);
  // node:crypto: the same with dsaEncoding "ieee-p1363"; the default (DER) must fail.
  const nk = createPublicKey({ key: header.jwk, format: "jwk" });
  const nd = nodeVerify("sha256", signingInput, { key: nk, dsaEncoding: "ieee-p1363" }, signature);
  const nDer = nodeVerify("sha256", signingInput, nk, signature);
  const tampered = new Uint8Array(signingInput);
  tampered[tampered.length - 1] ^= 1;
  const wcTampered = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, signature, tampered);
  console.log(`RFC 9449 ${name}: typ=${header.typ} alg=${header.alg} htm=${payload.htm} htu=${payload.htu} iat=${payload.iat}`);
  console.log(`  WebCrypto verifies: ${wc}  node:crypto (ieee-p1363) verifies: ${nd}  node:crypto default DER encoding: ${nDer}  tampered: ${wcTampered}`);
}

// ath of the example token (RFC 9449 §4.2: base64url SHA-256 of the ASCII token).
const ath = b64u(createHash("sha256").update(FIG13_TOKEN, "ascii").digest());
const claimed = split(FIG13).payload.ath;
console.log("RFC 9449 Figure 13 ath:", ath, ath === claimed ? "MATCHES the proof's ath claim" : `DIFFERS from ${claimed}`);

// htu: the target URI without query and fragment, with syntax- and scheme-based normalisation (§4.3).
for (const u of ["https://Server.Example.COM:443/token?x=1#f", "https://server.example.com/token/", "http://server.example.com:80/a/./b/../token"]) {
  const url = new URL(u);
  console.log(`  htu of ${u} -> ${url.origin}${url.pathname}`);
}

// Generated keys on WebCrypto: Ed25519 and ES256, sign and verify.
const ed = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
const edSig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, ed.privateKey, text.encode("x")));
const edJwk = await crypto.subtle.exportKey("jwk", ed.publicKey);
console.log("WebCrypto Ed25519: generateKey ok, signature", edSig.length, "bytes, verify:", await crypto.subtle.verify({ name: "Ed25519" }, ed.publicKey, edSig, text.encode("x")), " exported jwk:", edJwk.kty, edJwk.crv);
// Interop: a WebCrypto Ed25519 signature verified by node:crypto.
console.log("  node:crypto verifies the WebCrypto Ed25519 signature:", nodeVerify(null, text.encode("x"), createPublicKey({ key: edJwk as any, format: "jwk" }), edSig));
const ec = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
const ecSig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, ec.privateKey, text.encode("x")));
console.log("WebCrypto ES256: signature", ecSig.length, "bytes (raw r||s), verify:", await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, ec.publicKey, ecSig, text.encode("x")));
// A non-extractable key, as a browser DPoP client keeps it: the public half still exports.
const ne = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"])) as CryptoKeyPair;
let neExport = "";
try {
  await crypto.subtle.exportKey("jwk", ne.privateKey);
  neExport = "private half EXPORTED (unexpected)";
} catch {
  neExport = "private half refused";
}
console.log("non-extractable P-256 pair: public jwk exports:", (await crypto.subtle.exportKey("jwk", ne.publicKey)).kty, "-", neExport);

// Rough costs of one verification.
const { header, signingInput, signature } = split(FIG13);
const wkey = await crypto.subtle.importKey("jwk", header.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
const nkey = createPublicKey({ key: header.jwk, format: "jwk" });
const edKeys = generateKeyPairSync("ed25519");
const edMsg = Buffer.from(signingInput);
const edS = nodeSign(null, edMsg, edKeys.privateKey);
const N = 3000;
let t = performance.now();
for (let i = 0; i < N; i++) await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, wkey, signature, signingInput);
const wcUs = ((performance.now() - t) * 1000) / N;
t = performance.now();
for (let i = 0; i < N; i++) nodeVerify("sha256", signingInput, { key: nkey, dsaEncoding: "ieee-p1363" }, signature);
const nUs = ((performance.now() - t) * 1000) / N;
t = performance.now();
for (let i = 0; i < N; i++) nodeVerify(null, edMsg, edKeys.publicKey, edS);
const edUs = ((performance.now() - t) * 1000) / N;
t = performance.now();
for (let i = 0; i < N; i++) createPublicKey({ key: header.jwk, format: "jwk" });
const impUs = ((performance.now() - t) * 1000) / N;
console.log(`rough, ${N} iterations: ES256 verify WebCrypto (awaited) ~${wcUs.toFixed(1)} µs, node:crypto ~${nUs.toFixed(1)} µs; EdDSA verify node:crypto ~${edUs.toFixed(1)} µs; P-256 createPublicKey(jwk) ~${impUs.toFixed(1)} µs`);
