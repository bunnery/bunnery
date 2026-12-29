import { Buffer } from "node:buffer";

// The key that seals the store's secrets: 32 random bytes,
// as base64. In production, keep it in your secret manager.
const bytes = crypto.getRandomValues(new Uint8Array(32));
const key = Buffer.from(bytes).toString("base64");
await Bun.write(".env", `STORE_KEY=${key}\n`);
console.log("Saved the sealing key in .env");
