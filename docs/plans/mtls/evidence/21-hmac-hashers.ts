// Probe 21: HMAC-SHA256 and the digests a verifier needs, on Bun.
// - node:crypto createHmac and timingSafeEqual, including unequal lengths;
// - Bun.CryptoHasher: sha256/sha512, and its HMAC mode (a key as the second argument);
// - WebCrypto HMAC, for comparison;
// - rough per-call costs (a capability check, not a framework speed comparison).
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const key = Buffer.from("uzvJfB4u3N0Jy4T7NZ75MDVcr8zSTInedJtkgcu46YW4XByzNJjxBdtjUkdJPBtbmHhIDi6pcl8jsasjlTMtDQ==", "base64"); // RFC 9421 B.1.5
const base = Buffer.from('"@method": POST\n"@signature-params": ("@method");created=1618884473;keyid="k"');

const a = createHmac("sha256", key).update(base).digest();
console.log("createHmac sha256 bytes:", a.length);

// timingSafeEqual: equal, different content, different length.
console.log("timingSafeEqual(equal):", timingSafeEqual(a, Buffer.from(a)));
const b = Buffer.from(a);
b[31] ^= 1;
console.log("timingSafeEqual(one bit off):", timingSafeEqual(a, b));
try {
  console.log("timingSafeEqual(32 vs 31 bytes):", timingSafeEqual(a, a.subarray(0, 31)));
} catch (e) {
  console.log("timingSafeEqual(32 vs 31 bytes): threw", (e as { code?: string }).code, "-", (e as Error).message);
}

// Bun.CryptoHasher: plain and HMAC.
const H = (Bun as any).CryptoHasher;
const viaHasher = new H("sha256").update(base).digest();
console.log("CryptoHasher sha256 == createHash sha256:", Buffer.from(viaHasher).equals(createHash("sha256").update(base).digest()));
let hmacMode = "absent";
try {
  const hm = new H("sha256", key).update(base).digest();
  hmacMode = Buffer.from(hm).equals(a) ? "present, equals createHmac" : "present, DIFFERS from createHmac";
} catch (e) {
  hmacMode = `threw ${(e as Error).message}`;
}
console.log("CryptoHasher HMAC mode (new CryptoHasher('sha256', key)):", hmacMode);
console.log("CryptoHasher sha512 == createHash sha512:", Buffer.from(new H("sha512").update(base).digest()).equals(createHash("sha512").update(base).digest()));
console.log("Bun.SHA256.hash present:", typeof (Bun as any).SHA256?.hash, " Bun.SHA512.hash present:", typeof (Bun as any).SHA512?.hash);

// WebCrypto HMAC.
const ck = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
const wc = new Uint8Array(await crypto.subtle.sign("HMAC", ck, base));
console.log("WebCrypto HMAC == createHmac:", Buffer.from(wc).equals(a), " subtle.verify:", await crypto.subtle.verify("HMAC", ck, a, base));

// Rough costs.
function time(label: string, n: number, fn: () => unknown) {
  for (let i = 0; i < 200; i++) fn();
  const t = performance.now();
  for (let i = 0; i < n; i++) fn();
  console.log(`  ${label}: ~${(((performance.now() - t) * 1000) / n).toFixed(2)} µs`);
}
const small = base; // ~90 bytes: a signature base
const body1k = Buffer.alloc(1024, 97);
const body64k = Buffer.alloc(65536, 97);
console.log("rough per call (20,000 iterations each):");
time("createHmac sha256, signature base", 20000, () => createHmac("sha256", key).update(small).digest());
time("CryptoHasher HMAC sha256, signature base", 20000, () => new H("sha256", key).update(small).digest());
time("timingSafeEqual 32 bytes", 20000, () => timingSafeEqual(a, b));
time("createHash sha256, 1 KiB", 20000, () => createHash("sha256").update(body1k).digest());
time("CryptoHasher sha256, 1 KiB", 20000, () => new H("sha256").update(body1k).digest());
time("Bun.SHA256.hash, 1 KiB", 20000, () => (Bun as any).SHA256.hash(body1k));
time("createHash sha256, 64 KiB", 5000, () => createHash("sha256").update(body64k).digest());
time("CryptoHasher sha256, 64 KiB", 5000, () => new H("sha256").update(body64k).digest());
time("createHash sha512, 64 KiB", 5000, () => createHash("sha512").update(body64k).digest());
time("CryptoHasher sha512, 64 KiB", 5000, () => new H("sha512").update(body64k).digest());
{
  const n = 20000;
  const t = performance.now();
  for (let i = 0; i < n; i++) await crypto.subtle.sign("HMAC", ck, small);
  console.log(`  WebCrypto HMAC sign (awaited), signature base: ~${(((performance.now() - t) * 1000) / n).toFixed(2)} µs`);
}
