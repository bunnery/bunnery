// RFC 9180 base mode: DHKEM(X25519|P-256, HKDF-SHA256), HKDF-SHA256, AES-256-GCM, WebCrypto only.
const te = new TextEncoder(); const s = crypto.subtle;
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const i2 = (n: number) => new Uint8Array([n >> 8, n & 255]);
const hmac = async (k: Uint8Array, d: Uint8Array) => new Uint8Array(await s.sign("HMAC", await s.importKey("raw", k.length ? k : new Uint8Array(32), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), d));
const V = te.encode("HPKE-v1");
const lx = (salt: Uint8Array, suite: Uint8Array, l: string, ikm: Uint8Array) => hmac(salt, cat(V, suite, te.encode(l), ikm));
async function le(prk: Uint8Array, suite: Uint8Array, l: string, info: Uint8Array, L: number) { const full = cat(i2(L), V, suite, te.encode(l), info); let t = new Uint8Array(0), o = new Uint8Array(0), c = 1; while (o.length < L) { t = await hmac(prk, cat(t, full, new Uint8Array([c++]))); o = cat(o, t); } return o.slice(0, L); }
const E = new Uint8Array(0);
async function ctx(kem: number, dh: Uint8Array, enc: Uint8Array, pkR: Uint8Array, info: Uint8Array) {
  const ks = cat(te.encode("KEM"), i2(kem)); const hs = cat(te.encode("HPKE"), i2(kem), i2(1), i2(2));
  const ss = await le(await lx(E, ks, "eae_prk", dh), ks, "shared_secret", cat(enc, pkR), 32);
  const kc = cat(new Uint8Array([0]), await lx(E, hs, "psk_id_hash", E), await lx(E, hs, "info_hash", info));
  const sec = await lx(ss, hs, "secret", E);
  return { key: await le(sec, hs, "key", kc, 32), nonce: await le(sec, hs, "base_nonce", kc, 12) };
}
const hex = (h: string) => new Uint8Array(h.match(/../g)!.map(x => parseInt(x, 16)));
const out: any = { bun: Bun.version, rev: Bun.revision.slice(0, 9) };
async function run(name: string, kem: number, alg: any) {
  const kp: any = await s.generateKey(alg, true, ["deriveBits"]); const pkR = new Uint8Array(await s.exportKey("raw", kp.publicKey));
  const pub = await s.importKey("raw", pkR, alg, true, []); const info = te.encode("x"), aad = te.encode("POST /x");
  for (const size of [256, 16384, 1048576]) { const pt = crypto.getRandomValues(new Uint8Array(Math.min(size, 65536))); const data = new Uint8Array(size); data.set(pt);
    const N = size > 1e5 ? 100 : 1000; let tS = 0, tO = 0;
    for (let i = 0; i < N; i++) { let t = Bun.nanoseconds();
      const e: any = await s.generateKey(alg, true, ["deriveBits"]); const enc = new Uint8Array(await s.exportKey("raw", e.publicKey));
      const c = await ctx(kem, new Uint8Array(await s.deriveBits({ name: alg.name, public: pub }, e.privateKey, 256)), enc, pkR, info);
      const ct = await s.encrypt({ name: "AES-GCM", iv: c.nonce, additionalData: aad }, await s.importKey("raw", c.key, "AES-GCM", false, ["encrypt"]), data); tS += Bun.nanoseconds() - t; t = Bun.nanoseconds();
      const c2 = await ctx(kem, new Uint8Array(await s.deriveBits({ name: alg.name, public: await s.importKey("raw", enc, alg, true, []) }, kp.privateKey, 256)), enc, pkR, info);
      const p = new Uint8Array(await s.decrypt({ name: "AES-GCM", iv: c2.nonce, additionalData: aad }, await s.importKey("raw", c2.key, "AES-GCM", false, ["decrypt"]), ct)); tO += Bun.nanoseconds() - t;
      if (p.length !== size || p[5] !== data[5]) throw 1; }
    out[`${name} ${size}B`] = `seal ${(tS / N / 1000).toFixed(0)}us open ${(tO / N / 1000).toFixed(0)}us`; }
  // tamper control
  return pkR.length;
}
out.x25519Pub = await run("X25519", 0x20, { name: "X25519" }); out.p256Pub = await run("P-256", 0x10, { name: "ECDH", namedCurve: "P-256" });
// RFC 9180 A.1-style KDF check: X25519 DH from the published A.1.1 vector (shared_secret)
const pkRm = hex("3948cfe0ad1ddb695d780e59077195da6c56506b027329794ab02bca80815c4d"), skRm = hex("4612c550263fc8ad58375df3f557aac531d26850903e55a9f23f21d8534e8ac8"), enc = hex("37fda3567bdbd628e88668c3c8d7e97d1d1253b6d4ea6d44c150f741f1bf4431");
const pk8 = cat(hex("302e020100300506032b656e04220420"), skRm);
const dh = new Uint8Array(await s.deriveBits({ name: "X25519", public: await s.importKey("raw", enc, { name: "X25519" }, true, []) }, await s.importKey("pkcs8", pk8, { name: "X25519" }, false, ["deriveBits"]), 256));
const ks = cat(te.encode("KEM"), i2(0x20)); const ss = await le(await lx(E, ks, "eae_prk", dh), ks, "shared_secret", cat(enc, pkRm), 32);
out.rfc9180_A11_shared_secret_ok = Buffer.from(ss).toString("hex") === "fe0e18c9f024ce43799ae393c7e8fe8fce9d218875e8227b0187c04e7d2ea1fc";
for (const a of ["ML-KEM-768", "ChaCha20-Poly1305"]) try { await s.generateKey({ name: a } as any, true, (a[0] === "M" ? ["encapsulateBits", "decapsulateBits"] : ["encrypt", "decrypt"]) as any); out[a] = "yes"; } catch (e: any) { out[a] = e.name; }
console.log(out);
