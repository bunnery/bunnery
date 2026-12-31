import { createHmac } from "node:crypto";
import { Buffer } from "node:buffer";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

// The secret in an otpauth:// address is base32.
function base32(text: string): Buffer {
  let bits = "";
  for (const letter of text.replace(/=+$/, "")) {
    const value = ALPHABET.indexOf(letter.toUpperCase());
    bits += value.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let at = 0; at + 8 <= bits.length; at += 8) {
    bytes.push(Number.parseInt(bits.slice(at, at + 8), 2));
  }
  return Buffer.from(bytes);
}

// The six digits an authenticator app shows right now.
export function totp(uri: string): string {
  const secret = new URL(uri).searchParams.get("secret");
  const step = Math.floor(Date.now() / 30_000);
  const counter = Buffer.alloc(8);
  counter.writeUInt32BE(step, 4); // the high four bytes stay 0
  const mac = createHmac("sha1", base32(secret ?? ""))
    .update(counter)
    .digest();
  const at = (mac.at(-1) ?? 0) & 0x0f;
  const code = (mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, "0");
}
