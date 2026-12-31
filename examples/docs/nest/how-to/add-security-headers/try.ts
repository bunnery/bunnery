const base = "http://localhost:3000";

const shown = [
  "x-frame-options",
  "x-content-type-options",
  "referrer-policy",
  "permissions-policy",
];

const page = await fetch(`${base}/`);
console.log("GET /", page.status);
for (const name of shown) {
  console.log(`  ${name}: ${page.headers.get(name)}`);
}
console.log("  content-security-policy:");
const policy = page.headers.get("content-security-policy");
for (const directive of (policy ?? "").split(";")) {
  console.log(`    ${directive}`);
}

// An error answer carries the same headers.
const missing = await fetch(`${base}/nowhere`);
const all = [...shown, "content-security-policy"];
const set = all.filter((name) => missing.headers.has(name));
console.log("GET /nowhere", missing.status);
console.log(`  ${set.length} of the ${all.length} headers set`);
