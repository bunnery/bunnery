// Probe 10: small capability checks.
import https from "node:https";
import tls from "node:tls";
const s = https.createServer({});
console.log("https.Server#setSecureContext:", typeof (s as any).setSecureContext);
console.log("tls.Server#setSecureContext:", typeof (tls.createServer({}) as any).setSecureContext);
console.log("Uint8Array.fromBase64:", typeof (Uint8Array as any).fromBase64, " fromHex:", typeof (Uint8Array as any).fromHex, " toBase64:", typeof (new Uint8Array(1) as any).toBase64);
const h = "08:2E:B4:FF:FA:8F:AB:CC:6A:12:6F:F6:0C:8C:70:ED:BA:72:8D:C8:29:84:8D:EB:EC:AD:FF:0E:53:3C:A5:DB";
const bytes = (Uint8Array as any).fromHex(h.replaceAll(":", ""));
console.log("x5t#S256 of probe client cert:", bytes.toBase64({ alphabet: "base64url", omitPadding: true }));
console.log("Bun.randomUUIDv7:", typeof Bun.randomUUIDv7, Bun.randomUUIDv7());
process.exit(0);
