import { createHash } from "node:crypto";

// A service that answers range queries: given the first
// five characters of a password's SHA-1, it lists the
// rest of every leaked hash that starts with them.
const example = "https://breaches.example.com/range/";
const service = Bun.env.BREACH_RANGE_URL ?? example;

export async function isBreached(password: string) {
  const sha1 = createHash("sha1").update(password);
  const hash = sha1.digest("hex");
  const upper = hash.toUpperCase();
  const prefix = upper.slice(0, 5);
  const rest = upper.slice(5);
  const response = await fetch(service + prefix, {
    signal: AbortSignal.timeout(2000),
  });
  const { ok, status } = response;
  if (!ok) throw new Error(`the list answered ${status}`);
  // One "SUFFIX:COUNT" line per leaked hash.
  const lines = (await response.text()).split("\n");
  return lines.some((line) => line.startsWith(`${rest}:`));
}
