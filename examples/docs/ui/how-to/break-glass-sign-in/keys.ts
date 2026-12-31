import { randomBytes } from "node:crypto";

// The account's password: long, written down, kept in your safe.
const password = Bun.argv[2];
if (!password || password.length < 20) {
  throw new Error("Give a password of 20 characters or more");
}

// A secret for the authenticator app: 20 random bytes, in base32.
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
let bits = "";
for (const byte of randomBytes(20)) bits += byte.toString(2).padStart(8, "0");
const secret = (bits.match(/.{5}/g) ?? [])
  .map((chunk) => alphabet[Number.parseInt(chunk, 2)])
  .join("");

const hash = await Bun.password.hash(password);
const label = encodeURIComponent("Security dashboard:break-glass");
// Bun expands a $ in a .env value, even in single quotes: escape each.
console.log(`BREAK_GLASS_PASSWORD_HASH="${hash.replaceAll("$", "\\$")}"`);
console.log(`BREAK_GLASS_TOTP_SECRET=${secret}`);
console.log(
  `# In your authenticator app: otpauth://totp/${label}?secret=${secret}`,
);
