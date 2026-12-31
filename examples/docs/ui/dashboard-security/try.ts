const page = await fetch("http://localhost:3000/admin/jobs/");
const html = await page.text();

// The page's own security policy: everything from this origin only.
const policy = page.headers.get("content-security-policy") ?? "";
for (const name of [
  "default-src",
  "script-src",
  "connect-src",
  "frame-ancestors",
]) {
  const directive = policy
    .split("; ")
    .find((part) => part.startsWith(`${name} `));
  // The nonce is new on every answer.
  console.log(
    directive?.replace(/'nonce-[^']+'/, "'nonce-…'") ?? `${name}: not set`,
  );
}
console.log(`Cache-Control: ${page.headers.get("cache-control")}`);
console.log(`Referrer-Policy: ${page.headers.get("referrer-policy")}`);

// Every script and stylesheet carries its hash.
const tags = [
  ...html.matchAll(
    /<(?:script|link) [^>]*(?:src|href)="[^"]*\/assets\/[^>]*>/g,
  ),
];
const hashed = tags.filter(([tag]) => tag.includes('integrity="sha384-'));
console.log(
  `Script and style files: ${tags.length}, with a hash: ${hashed.length}`,
);

// The page opened without signing in; the data did not.
const queues = await fetch("http://localhost:3000/admin/jobs-api/queues");
console.log(`Page: ${page.status}, the API signed out: ${queues.status}`);
const mine = await fetch("http://localhost:3000/admin/jobs-api/queues", {
  headers: { cookie: "session=ada" },
});
console.log(`The API signed in: ${mine.status}`);
