import { Buffer } from "node:buffer";

// Two 32-byte keys, as base64: October's, then November's.
// In production, keep them in your secret manager.
const key = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Buffer.from(bytes).toString("base64");
};
const lines = [`STORE_KEY_2026_10=${key()}`, `STORE_KEY_2026_11=${key()}`];
await Bun.write(".env", `${lines.join("\n")}\n`);
console.log("Saved two keys in .env");
