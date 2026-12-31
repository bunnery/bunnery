// Run once: the account's password hash and its
// authenticator secret, for the server's environment.
const password = "replace-me-with-a-long-passphrase";
const hash = await Bun.password.hash(password);

// 20 random bytes in base32: what an authenticator app
// takes, typed in or from a QR code.
const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const bytes = crypto.getRandomValues(new Uint8Array(20));
let bits = "";
for (const byte of bytes) bits += byte.toString(2).padStart(8, "0");
let secret = "";
for (let i = 0; i < bits.length; i += 5) {
  secret += letters[Number.parseInt(bits.slice(i, i + 5), 2)];
}

// Bun expands `$` in .env, even inside quotes, so each
// `$` of the hash is escaped (oven-sh/bun#51854).
const escaped = hash.replaceAll("$", "\\$");
const env = [
  `BREAK_GLASS_PASSWORD_HASH=${escaped}`,
  `BREAK_GLASS_TOTP_SECRET=${secret}`,
];
await Bun.write(".env", `${env.join("\n")}\n`);
console.log("Written to .env");
