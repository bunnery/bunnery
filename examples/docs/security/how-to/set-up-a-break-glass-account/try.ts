import { createHmac } from "node:crypto";
import { Buffer } from "node:buffer";
import { z } from "zod";

const api = "http://127.0.0.1:3000/security/api";
const csrf = { "X-Bun-Security-Csrf": "1" };

// The code an authenticator app shows: RFC 6238, the
// secret in base32, 30-second steps, 6 digits.
function totp(secret: string, at = Date.now()) {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const letter of secret) {
    bits += letters.indexOf(letter).toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
  }
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac("sha1", Buffer.from(bytes));
  const hash = mac.update(step).digest();
  const offset = (hash.at(-1) ?? 0) & 0x0f;
  const number = hash.readUInt32BE(offset) & 0x7fffffff;
  return String(number % 1_000_000).padStart(6, "0");
}

const secret = Bun.env.BREAK_GLASS_TOTP_SECRET ?? "";
const password = "replace-me-with-a-long-passphrase";
const Session = z.object({ token: z.string(), header: z.string() });

async function signIn(label: string, pass: string, code: string) {
  const response = await fetch(`${api}/break-glass/session`, {
    method: "POST",
    headers: { ...csrf, "Content-Type": "application/json" },
    body: JSON.stringify({ password: pass, code }),
  });
  const body: unknown = await response.json();
  console.log(`${label}: ${response.status}`);
  return response.ok ? Session.parse(body) : undefined;
}

const services = await fetch(`${api}/services`);
console.log(`Ordinary sign-in: ${services.status}`);

const code = totp(secret);
const session = await signIn("Password and code", password, code);
if (session) {
  const headers = { [session.header]: session.token };
  const listed = await fetch(`${api}/services`, { headers });
  console.log(`  with its token: ${listed.status}`);
}
// A code works once: this is the first failure.
await signIn("The same code again", password, code);

// Four more failures: five in all lock the account.
for (let i = 2; i <= 5; i++) {
  await signIn(`Failure ${i}`, "guess", totp(secret));
}
const next = totp(secret, Date.now() + 30_000);
await signIn("Then the right ones", password, next);
