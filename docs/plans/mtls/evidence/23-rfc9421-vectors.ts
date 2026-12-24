// Probe 23: RFC 9421 signature bases built by hand for the RFC's own test
// vectors, B.2.5 (hmac-sha256, test-shared-secret) and B.2.6 (ed25519,
// test-key-ed25519), parsed from the published Signature-Input and Signature
// fields with a minimal Structured Fields reader. Both algorithms are
// deterministic, so the signature computed here must equal the published one
// byte for byte, and the published one must verify. Negative controls: a base
// with one changed component, and the label put into the base, must fail.
import { createHash, createHmac, createPrivateKey, createPublicKey, sign, timingSafeEqual, verify } from "node:crypto";

// The RFC's test-request (B.2), as a Bun Request.
const request = new Request("https://example.com/foo?param=Value&Pet=dog", {
  method: "POST",
  headers: {
    Host: "example.com",
    Date: "Tue, 20 Apr 2021 02:07:55 GMT",
    "Content-Type": "application/json",
    "Content-Digest": "sha-512=:WZDPaVn/7XgHaAy8pmojAkGWoRx2UFChF41A2svX+TaPm+AbwAgBWnrIiYllu7BNNyealdVLvRwEmTHWXvJwew==:",
    "Content-Length": "18",
  },
  body: '{"hello": "world"}',
});

// ---- A minimal Structured Fields reader: enough for Signature-Input and Signature (RFC 8941 §4.2).
interface Item { value: string | number | Uint8Array; params: [string, string | number][] }
function parseDictionary(input: string): Map<string, Item | { inner: Item[]; params: [string, string | number][] }> {
  let i = 0;
  const out = new Map<string, Item | { inner: Item[]; params: [string, string | number][] }>();
  const ws = () => { while (input[i] === " ") i++; };
  const key = () => { const m = /^[a-z*][a-z0-9_\-.*]*/.exec(input.slice(i)); if (!m) throw new Error(`key at ${i}`); i += m[0].length; return m[0]; };
  const bare = (): string | number | Uint8Array => {
    if (input[i] === '"') {
      let s = ""; i++;
      while (input[i] !== '"') { if (input[i] === "\\") i++; s += input[i++]; if (i > input.length) throw new Error("unterminated string"); }
      i++; return s;
    }
    if (input[i] === ":") {
      const end = input.indexOf(":", i + 1); const b = (Uint8Array as any).fromBase64(input.slice(i + 1, end)); i = end + 1; return b;
    }
    const m = /^-?\d{1,15}/.exec(input.slice(i)); if (!m) throw new Error(`item at ${i}`); i += m[0].length; return Number(m[0]);
  };
  const params = () => {
    const ps: [string, string | number][] = [];
    while (input[i] === ";") { i++; ws(); const k = key(); let v: string | number = 1; if (input[i] === "=") { i++; v = bare() as string | number; } ps.push([k, v]); }
    return ps;
  };
  while (i < input.length) {
    const k = key();
    if (input[i] !== "=") throw new Error("boolean members unsupported here");
    i++;
    if (input[i] === "(") {
      i++; const inner: Item[] = [];
      while (true) { ws(); if (input[i] === ")") { i++; break; } const v = bare(); inner.push({ value: v, params: params() }); }
      out.set(k, { inner, params: params() });
    } else {
      out.set(k, { value: bare(), params: params() });
    }
    ws(); if (input[i] === ",") { i++; ws(); }
  }
  return out;
}

// ---- The signature base (RFC 9421 §2.5), for the derived components these vectors use and plain fields.
function componentValue(req: Request, name: string): string {
  const url = new URL(req.url);
  switch (name) {
    case "@method": return req.method;
    case "@authority": return url.host.toLowerCase(); // default port already omitted by URL
    case "@path": return url.pathname;
    case "@query": return url.search === "" ? "?" : url.search;
    case "@target-uri": return url.href;
    case "@scheme": return url.protocol.slice(0, -1);
    default: {
      if (name.startsWith("@")) throw new Error(`unknown derived component ${name}`);
      const v = req.headers.get(name);
      if (v === null) throw new Error(`missing field ${name}`); // §2.5: a covered field that is absent is an error
      return v.trim();
    }
  }
}
function signatureBase(req: Request, signatureInputValue: string, label: string): string {
  const member = parseDictionary(signatureInputValue).get(label);
  if (!member || !("inner" in member)) throw new Error(`no inner list for ${label}`);
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const c of member.inner) {
    const name = c.value as string;
    if (c.params.length > 0) throw new Error("component parameters not handled by this probe");
    if (seen.has(name)) throw new Error(`duplicate component ${name}`); // §2.5 step 2.1
    seen.add(name);
    lines.push(`"${name}": ${componentValue(req, name)}`);
  }
  // §2.3 / §4.1: the @signature-params value is the Signature-Input member exactly as serialised, without its label.
  const params = signatureInputValue.slice(signatureInputValue.indexOf("=") + 1);
  lines.push(`"@signature-params": ${params}`);
  const base = lines.join("\n");
  if (!/^[\x20-\x7e\n]*$/.test(base)) throw new Error("non-ASCII signature base"); // §2.5 step 4
  return base;
}

// ---- B.2.5 hmac-sha256.
const secret = Buffer.from("uzvJfB4u3N0Jy4T7NZ75MDVcr8zSTInedJtkgcu46YW4XByzNJjxBdtjUkdJPBtbmHhIDi6pcl8jsasjlTMtDQ==", "base64");
const b25Input = 'sig-b25=("date" "@authority" "content-type");created=1618884473;keyid="test-shared-secret"';
const b25Sig = "sig-b25=:pxcQw6G3AjtMBQjwo8XzkZf/bws5LelbaMk5rGIGtE8=:";
const base25 = signatureBase(request, b25Input, "sig-b25");
console.log("B.2.5 signature base:\n" + base25.split("\n").map((l) => "  | " + l).join("\n"));
const published25 = (parseDictionary(b25Sig).get("sig-b25") as Item).value as Uint8Array;
const mine25 = createHmac("sha256", secret).update(base25).digest();
console.log("B.2.5 HMAC computed == published:", timingSafeEqual(mine25, published25));
// §3.3.3's wording can be read as "SHA-256 the base, then HMAC the digest"; that reading does not reproduce the vector.
const prehashed = createHmac("sha256", secret).update(createHash("sha256").update(base25).digest()).digest();
console.log("control: HMAC over SHA-256(base) instead of the base == published:", timingSafeEqual(prehashed, published25));
console.log("B.2.5 params:", JSON.stringify((parseDictionary(b25Input).get("sig-b25") as { params: unknown }).params));

// ---- B.2.6 ed25519.
const edPub = createPublicKey("-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAJrQLj5P/89iXES9+vFgrIy29clF9CC/oPPsw3c5D0bs=\n-----END PUBLIC KEY-----\n");
// RFC 9421 B.1.4's published test-key-ed25519, as a JWK (the same key as the
// RFC's PEM; a test vector, not a secret).
const edPriv = createPrivateKey({
  key: { kty: "OKP", crv: "Ed25519", x: "JrQLj5P_89iXES9-vFgrIy29clF9CC_oPPsw3c5D0bs", d: "n4Ni-HpISpVObnQMW0wOhCKROaIKqKtW_2ZYb2p9KcU" },
  format: "jwk",
});
const b26Input = 'sig-b26=("date" "@method" "@path" "@authority" "content-type" "content-length");created=1618884473;keyid="test-key-ed25519"';
const b26Sig = "sig-b26=:wqcAqbmYJ2ji2glfAMaRy4gruYYnx2nEFN2HN6jrnDnQCK1u02Gb04v9EDgwUPiu4A0w6vuQv5lIp5WPpBKRCw==:";
const base26 = signatureBase(request, b26Input, "sig-b26");
console.log("B.2.6 signature base:\n" + base26.split("\n").map((l) => "  | " + l).join("\n"));
const published26 = (parseDictionary(b26Sig).get("sig-b26") as Item).value as Uint8Array;
console.log("B.2.6 published signature verifies:", verify(null, Buffer.from(base26), edPub, published26));
console.log("B.2.6 signature computed here == published:", Buffer.from(sign(null, Buffer.from(base26), edPriv)).equals(Buffer.from(published26)));
// WebCrypto verifies the same.
const wk = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", x: "JrQLj5P_89iXES9-vFgrIy29clF9CC_oPPsw3c5D0bs" }, { name: "Ed25519" }, false, ["verify"]);
console.log("B.2.6 WebCrypto verifies:", await crypto.subtle.verify({ name: "Ed25519" }, wk, published26, new TextEncoder().encode(base26)));

// ---- Negative controls.
const altered = new Request(request.url.replace("/foo", "/fop"), { method: "POST", headers: request.headers, body: '{"hello": "world"}' });
console.log("control: @path changed -> verifies:", verify(null, Buffer.from(signatureBase(altered, b26Input, "sig-b26")), edPub, published26));
const withLabel = base26.replace('"@signature-params": ', '"@signature-params": sig-b26=');
console.log("control: label inside @signature-params -> verifies:", verify(null, Buffer.from(withLabel), edPub, published26));
const reordered = 'sig-b26=("date" "@method" "@path" "@authority" "content-type" "content-length");keyid="test-key-ed25519";created=1618884473';
console.log("control: parameters re-ordered -> verifies:", verify(null, Buffer.from(signatureBase(request, reordered, "sig-b26")), edPub, published26));
try {
  signatureBase(request, 'sig=("@method" "x-missing");created=1', "sig");
} catch (e) {
  console.log("control: a covered field that is absent ->", (e as Error).message);
}
try {
  signatureBase(request, 'sig=("@method" "@method");created=1', "sig");
} catch (e) {
  console.log("control: a component listed twice ->", (e as Error).message);
}

// ---- @target-uri for this request (no vector covers it; shown for the plan's "sign the public URL" point).
console.log('"@target-uri" from Bun\'s Request.url:', componentValue(request, "@target-uri"));
console.log('"@target-uri" of a request whose url Bun built from http://127.0.0.1:3000 (a proxy in front):', componentValue(new Request("http://127.0.0.1:3000/foo?param=Value&Pet=dog"), "@target-uri"));
