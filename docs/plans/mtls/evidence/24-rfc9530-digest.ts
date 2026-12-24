// Probe 24: RFC 9530 Content-Digest against published values:
// - the RFC 9421 test-request's sha-512 over {"hello": "world"} (18 bytes, no LF);
// - RFC 9530 B.1's sha-256 over {"hello": "world"} followed by an LF (19 bytes);
// - RFC 9530 B.4's response sha-256 over the brotli-encoded bytes given in hex
//   (the digest is of the content as sent, encoded, not of the decoded JSON;
//   the hex printed there does not decode, so the bytes are re-made here).
// Then: one dictionary carrying two digests, and the empty body.
import { createHash } from "node:crypto";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";

const b64 = (b: Uint8Array) => (b as any).toBase64() as string;
const H = (Bun as any).CryptoHasher;
const field = (alg: "sha-256" | "sha-512", body: Uint8Array) =>
  `${alg}=:${b64(createHash(alg === "sha-256" ? "sha256" : "sha512").update(body).digest())}:`;

const json = new TextEncoder().encode('{"hello": "world"}');
const jsonLf = new TextEncoder().encode('{"hello": "world"}\n');

const want9421 = "sha-512=:WZDPaVn/7XgHaAy8pmojAkGWoRx2UFChF41A2svX+TaPm+AbwAgBWnrIiYllu7BNNyealdVLvRwEmTHWXvJwew==:";
const got9421 = field("sha-512", json);
console.log("RFC 9421 B.2 test-request Content-Digest:", got9421 === want9421 ? "MATCHES" : `DIFFERS: ${got9421}`);

const want9530b1 = "sha-256=:RK/0qy18MlBSVnWgjwz6lZEWjP/lF5HF9bvEF8FabDg=:";
console.log("RFC 9530 B.1 (with the LF):", field("sha-256", jsonLf) === want9530b1 ? "MATCHES" : `DIFFERS: ${field("sha-256", jsonLf)}`);
console.log("  control, the same JSON without the LF:", field("sha-256", json), field("sha-256", json) === want9530b1 ? "(same: control failed)" : "(differs, as it must)");

const printed = (Uint8Array as any).fromHex("8B08807B2268656C6C6F223A2022776F726C64227D0A03") as Uint8Array;
const want9530b4 = "sha-256=:d435Qo+nKZ+gLcUHn7GQtQ72hiBVAgqoLsZnZPiTGPk=:";
console.log("RFC 9530 B.4, the hex bytes as printed:", field("sha-256", printed) === want9530b4 ? "MATCHES" : `DIFFERS: ${field("sha-256", printed)}`);
let decodes = "";
try {
  decodes = JSON.stringify(brotliDecompressSync(printed).toString());
} catch (e) {
  decodes = `does not decode (${(e as Error).message})`;
}
console.log("  the printed bytes, brotli-decoded:", decodes);
const encoded = brotliCompressSync(jsonLf);
console.log("  node:zlib brotli of the JSON + LF:", Buffer.from(encoded).toString("hex"), "->", field("sha-256", encoded) === want9530b4 ? "its sha-256 MATCHES the published digest" : `DIFFERS: ${field("sha-256", encoded)}`);

// Bun.CryptoHasher gives the same bytes.
console.log("Bun.CryptoHasher sha512 base64 equals:", `sha-512=:${b64(new H("sha512").update(json).digest())}:` === want9421);

// Two digests in one dictionary; a verifier picks the one it accepts (§2, §6.6).
console.log("two digests:", `${field("sha-256", json)}, ${field("sha-512", json)}`);
console.log("empty body sha-256:", field("sha-256", new Uint8Array(0)));

// What Bun's fetch sends: does it add or rewrite Content-Digest? (A local echo, port 0.)
const server = Bun.serve({ port: 0, fetch: async (req) => Response.json({ cd: req.headers.get("content-digest"), te: req.headers.get("transfer-encoding"), cl: req.headers.get("content-length"), len: (await req.arrayBuffer()).byteLength }) });
const r1 = await (await fetch(server.url, { method: "POST", body: json })).json();
const r2 = await (await fetch(server.url, { method: "POST", body: json, headers: { "content-digest": want9421 } })).json();
const stream = new ReadableStream({ start(c) { c.enqueue(json); c.close(); } });
const r3 = await (await fetch(server.url, { method: "POST", body: stream, headers: { "content-digest": want9421 } })).json();
console.log("fetch with no Content-Digest -> server saw:", JSON.stringify(r1));
console.log("fetch with Content-Digest   -> server saw:", JSON.stringify(r2));
console.log("fetch streamed body          -> server saw:", JSON.stringify(r3));
server.stop(true);
