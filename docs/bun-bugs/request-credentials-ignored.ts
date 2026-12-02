/**
 * `Request#credentials` ignores the `RequestInit` value and always reads
 * "include", where the Fetch Standard (and Node.js and browsers) read the
 * value given, or "same-origin" by default; a copy keeps "include" too
 * (oven-sh/bun#49880, first reported as #17052 on 1.2.2).
 *
 *   bun docs/bun-bugs/request-credentials-ignored.ts
 *
 * Prints what each request reads. Exits 1 while the bug is present, 0 once
 * every request and its copy read the value given.
 */
import process from "node:process";

console.log(`Bun ${Bun.version} (${Bun.revision})`);

const cases: [RequestInit["credentials"], string][] = [
  ["same-origin", "same-origin"],
  ["omit", "omit"],
  ["include", "include"],
  [undefined, "same-origin"],
];
let wrong = 0;
for (const [given, expected] of cases) {
  const request = new Request("https://example.com", { credentials: given });
  const copied = new Request(request).credentials;
  console.log(
    `credentials: ${String(given)} -> ${request.credentials}, copied ${copied} (expected ${expected})`,
  );
  if (request.credentials !== expected || copied !== expected) wrong++;
}
console.log(wrong === 0 ? "fixed" : `${wrong} of ${cases.length} wrong`);
process.exit(wrong === 0 ? 0 : 1);
