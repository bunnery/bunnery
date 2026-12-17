// Server side, synchronous node:crypto; same RFC 9180 suite as spike.ts (X25519/HKDF-SHA256/AES-256-GCM)
import { createCipheriv, createDecipheriv, createHmac, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync } from "node:crypto";
const te = new TextEncoder(), B = Buffer, i2 = (n: number) => B.from([n >> 8, n & 255]), V = B.from("HPKE-v1"), E = B.alloc(0);
const hm = (k: Uint8Array, d: Uint8Array) => createHmac("sha256", k).update(d).digest();
const lx = (salt: Uint8Array, su: Uint8Array, l: string, ikm: Uint8Array) => hm(salt, B.concat([V, su, B.from(l), ikm]));
const le = (prk: Uint8Array, su: Uint8Array, l: string, info: Uint8Array, L: number) => { const f = B.concat([i2(L), V, su, B.from(l), info]); let t = E, o = E, c = 1; while (o.length < L) { t = hm(prk, B.concat([t, f, B.from([c++])])); o = B.concat([o, t]); } return o.subarray(0, L); };
const KS = B.concat([B.from("KEM"), i2(0x20)]), HS = B.concat([B.from("HPKE"), i2(0x20), i2(1), i2(2)]);
export function sched(dh: Uint8Array, enc: Uint8Array, pkR: Uint8Array, info: Uint8Array) { const ss = le(lx(E, KS, "eae_prk", dh), KS, "shared_secret", B.concat([enc, pkR]), 32); const kc = B.concat([B.from([0]), lx(E, HS, "psk_id_hash", E), lx(E, HS, "info_hash", info)]); const s = lx(ss, HS, "secret", E); return { key: le(s, HS, "key", kc, 32), nonce: le(s, HS, "base_nonce", kc, 12), exp: le(s, HS, "exp", kc, 32) }; }
export const exportS = (c: any, l: string, L = 32) => le(c.exp, HS, "sec", B.from(l), L);
export const nonceAt = (n: Uint8Array, seq: number) => { const o = B.from(n); let s = seq; for (let i = 11; i > 5; i--) { o[i] ^= s & 255; s = Math.floor(s / 256); } return o; };
export const gseal = (k: Uint8Array, n: Uint8Array, aad: Uint8Array, d: Uint8Array) => { const c = createCipheriv("aes-256-gcm", k, n); c.setAAD(aad); return B.concat([c.update(d), c.final(), c.getAuthTag()]); };
export const gopen = (k: Uint8Array, n: Uint8Array, aad: Uint8Array, d: Uint8Array) => { const c = createDecipheriv("aes-256-gcm", k, n); c.setAAD(aad); c.setAuthTag(d.subarray(d.length - 16)); return B.concat([c.update(d.subarray(0, d.length - 16)), c.final()]); };
export const keyPair = () => { const { publicKey, privateKey } = generateKeyPairSync("x25519"); return { privateKey, raw: B.from(publicKey.export({ format: "jwk" }).x!, "base64url") }; };
const pub = (raw: Uint8Array) => createPublicKey({ key: { kty: "OKP", crv: "X25519", x: B.from(raw).toString("base64url") }, format: "jwk" });
export const recv = (kp: any, enc: Uint8Array, info: Uint8Array) => sched(diffieHellman({ privateKey: kp.privateKey, publicKey: pub(enc) }), enc, kp.raw, info);
export const send = (pkR: Uint8Array, info: Uint8Array) => { const e = keyPair(); return { enc: e.raw, ...sched(diffieHellman({ privateKey: e.privateKey, publicKey: pub(pkR) }), e.raw, pkR, info) }; };
if (import.meta.main) {
  const kp = keyPair(), info = te.encode("x"), aad = te.encode("a"); const r: any = {};
  for (const size of [256, 16384, 1048576, 26214400]) { const d = new Uint8Array(size), N = size > 5e6 ? 5 : size > 1e5 ? 100 : 2000; let a = 0, b = 0; for (let i = 0; i < N; i++) { let t = Bun.nanoseconds(); const c = send(kp.raw, info), ct = gseal(c.key, nonceAt(c.nonce, 0), aad, d); a += Bun.nanoseconds() - t; t = Bun.nanoseconds(); const c2 = recv(kp, c.enc, info); const p = gopen(c2.key, nonceAt(c2.nonce, 0), aad, ct); b += Bun.nanoseconds() - t; if (p.length !== size) throw 1; } r[size] = `seal ${(a / N / 1e3).toFixed(0)}us open ${(b / N / 1e3).toFixed(0)}us`; }
  const c = send(kp.raw, info), msg = new Uint8Array(200); let t = Bun.nanoseconds(); for (let i = 0; i < 20000; i++) gseal(c.key, nonceAt(c.nonce, i), aad, msg); r.sessionFrame200B = `${((Bun.nanoseconds() - t) / 20000 / 1e3).toFixed(1)}us`;
  const H = (h: string) => B.from(h, "hex"); // RFC 9180 A.1.1 shared secret; plus full AES-256-GCM base-mode self consistency
  const sk = createPrivateKey({ key: B.concat([H("302e020100300506032b656e04220420"), H("4612c550263fc8ad58375df3f557aac531d26850903e55a9f23f21d8534e8ac8")]), format: "der", type: "pkcs8" });
  const enc = H("37fda3567bdbd628e88668c3c8d7e97d1d1253b6d4ea6d44c150f741f1bf4431"), pk = H("3948cfe0ad1ddb695d780e59077195da6c56506b027329794ab02bca80815c4d");
  r.rfcSecret = le(lx(E, KS, "eae_prk", diffieHellman({ privateKey: sk, publicKey: pub(enc) })), KS, "shared_secret", B.concat([enc, pk]), 32).toString("hex") === "fe0e18c9f024ce43799ae393c7e8fe8fce9d218875e8227b0187c04e7d2ea1fc";
  console.log("node:crypto sync", r);
}
