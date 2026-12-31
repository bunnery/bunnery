import { z } from "zod";

/** The parts of the OpenAPI document this script reads. */
const Document = z.object({
  openapi: z.string(),
  paths: z.record(z.string(), z.json()),
});

const base = "http://localhost:3000";

const page = await fetch(`${base}/docs`);
console.log("page", page.status, page.headers.get("content-type"));

// The policy the page is served under: every source is this app.
const policy = page.headers.get("content-security-policy") ?? "";
for (const directive of policy.split(";")) {
  const [name, ...sources] = directive.trim().split(" ");
  if (!name?.endsWith("-src")) continue;
  // A nonce changes on every request.
  const shown = sources.map((s) => s.replace(/^'nonce-.*'$/, "'nonce-…'"));
  console.log(` ${name} ${shown.join(" ")}`);
}

// Every script and stylesheet the page loads, without its hash.
const html = await page.text();
for (const [, url] of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) {
  console.log(" loads", url?.replace(/-\w+(\.\w+)$/, "$1"));
}

const json = await fetch(`${base}/api-json`);
const { openapi, paths } = Document.parse(await json.json());
console.log("document", openapi, Object.keys(paths).join(" "));
