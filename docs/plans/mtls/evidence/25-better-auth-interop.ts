// Probe 25: interoperability with better-auth's own OAuth helpers (the
// version in the repository's lock), which @bunnery/auth could lean on:
// - an RFC 7523 client assertion signed by better-auth's
//   signPrivateKeyJwtClientAssertion (EdDSA), checked by a hand-written
//   verifier on node:crypto, claim by claim;
// - a DPoP proof made by hand on WebCrypto (as a browser or a partner would),
//   checked by better-auth's verifyDpopProof, then replayed (refused), then
//   sent for another method (refused).
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { createInMemoryDpopReplayStore, deriveDpopJkt, signPrivateKeyJwtClientAssertion, verifyDpopProof } from "@better-auth/core/oauth2";

const fromB64u = (s: string) => (Uint8Array as any).fromBase64(s, { alphabet: "base64url" }) as Uint8Array;
const b64u = (b: Uint8Array) => (b as any).toBase64({ alphabet: "base64url", omitPadding: true }) as string;
const enc = new TextEncoder();
const json = (b: Uint8Array) => JSON.parse(new TextDecoder().decode(b));
const pkg = await Bun.file(new URL("../../../../node_modules/better-auth/package.json", import.meta.url)).json();
console.log("better-auth", pkg.version);

// ---- RFC 7523: better-auth signs, we verify.
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const jwk = privateKey.export({ format: "jwk" }) as JsonWebKey;
const tokenEndpoint = "https://api.example.test/oauth/token";
const assertion = await signPrivateKeyJwtClientAssertion({ clientId: "partner-a", tokenEndpoint, privateKeyJwk: jwk, kid: "k1", algorithm: "EdDSA", expiresIn: 120 });
const [h, p, s] = assertion.split(".");
const header = json(fromB64u(h!));
const claims = json(fromB64u(p!));
const sigOk = verify(null, enc.encode(`${h}.${p}`), publicKey, fromB64u(s!));
console.log("client assertion header:", JSON.stringify(header));
console.log("client assertion claims:", Object.keys(claims).sort().join(","), " iss=sub=client_id:", claims.iss === "partner-a" && claims.sub === "partner-a", " aud=token endpoint:", claims.aud === tokenEndpoint, " lifetime s:", claims.exp - claims.iat, " jti length:", String(claims.jti).length);
console.log("EdDSA signature verifies on node:crypto:", sigOk);

// ---- RFC 9449: we make the proof (WebCrypto ES256 and EdDSA), better-auth verifies.
async function proof(alg: "ES256" | "EdDSA", method: string, url: string, accessToken?: string) {
  const algo = alg === "ES256" ? { name: "ECDSA", namedCurve: "P-256" } : { name: "Ed25519" };
  const pair = (await crypto.subtle.generateKey(algo as any, false, ["sign", "verify"])) as CryptoKeyPair;
  const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const publicJwk = alg === "ES256" ? { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y } : { kty: pub.kty, crv: pub.crv, x: pub.x };
  const make = async (m: string) => {
    const hdr = b64u(enc.encode(JSON.stringify({ typ: "dpop+jwt", alg, jwk: publicJwk })));
    const body: Record<string, unknown> = { jti: crypto.randomUUID(), htm: m, htu: url, iat: Math.floor(Date.now() / 1000) };
    if (accessToken) body.ath = b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(accessToken))));
    const pl = b64u(enc.encode(JSON.stringify(body)));
    const sig = new Uint8Array(await crypto.subtle.sign(alg === "ES256" ? { name: "ECDSA", hash: "SHA-256" } : { name: "Ed25519" }, pair.privateKey, enc.encode(`${hdr}.${pl}`)));
    return `${hdr}.${pl}.${b64u(sig)}`;
  };
  return { make, publicJwk };
}
for (const alg of ["ES256", "EdDSA"] as const) {
  const url = "https://api.example.test/partner/orders";
  const { make, publicJwk } = await proof(alg, "POST", url, "an-access-token");
  const jwt = await make("POST");
  const replayStore = createInMemoryDpopReplayStore();
  const expectedJkt = await deriveDpopJkt(publicJwk as any);
  const ok = await verifyDpopProof({ proofJwt: jwt, method: "POST", url: url + "?page=2", accessToken: "an-access-token", expectedJkt, requireAth: true, replayStore });
  console.log(`${alg} proof: better-auth verifies (query on the request URL ignored): jkt matches=${ok.jkt === expectedJkt} htu=${ok.htu}`);
  const again = await verifyDpopProof({ proofJwt: jwt, method: "POST", url, accessToken: "an-access-token", expectedJkt, requireAth: true, replayStore }).then(() => "ACCEPTED", (e: Error & { code?: string }) => `refused (${e.code}: ${e.message})`);
  console.log(`  the same proof again: ${again}`);
  const other = await verifyDpopProof({ proofJwt: await make("POST"), method: "GET", url, accessToken: "an-access-token", expectedJkt, requireAth: true, replayStore }).then(() => "ACCEPTED", (e: Error & { code?: string }) => `refused (${e.code}: ${e.message})`);
  console.log(`  a fresh proof for POST sent as GET: ${other}`);
  const wrongToken = await verifyDpopProof({ proofJwt: await make("POST"), method: "POST", url, accessToken: "another-token", expectedJkt, requireAth: true, replayStore }).then(() => "ACCEPTED", (e: Error & { code?: string }) => `refused (${e.code}: ${e.message})`);
  console.log(`  a fresh proof with another access token: ${wrongToken}`);
}
// The jwk import for EdDSA the way a hand verifier would do it.
console.log("node:crypto imports an OKP public jwk:", createPublicKey({ key: (publicKey.export({ format: "jwk" }) as any), format: "jwk" }).asymmetricKeyType);
