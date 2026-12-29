const page = await fetch("http://localhost:3000/docs/");
const html = await page.text();
const policy = page.headers.get("content-security-policy") ?? "";

// Every script and stylesheet the page names.
const assets = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)];
const urls = assets.map((match) => match[1] ?? "");
const elsewhere = urls.filter((url) => !url.startsWith("/docs/"));
const checked = [...html.matchAll(/integrity="sha384-/g)].length;

console.log(`Page: ${page.status}`);
console.log(
  `Files it loads: ${urls.length}, from another site: ${elsewhere.length}`,
);
console.log(`Files checked by their hash: ${checked}`);
console.log(`Policy: ${policy.replace(/'nonce-[^']+'/, "'nonce-…'")}`);

const document = await fetch("http://localhost:3000/docs/openapi.json");
console.log(`Document: ${document.status}`);
