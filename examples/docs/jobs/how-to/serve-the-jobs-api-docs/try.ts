import { z } from "zod";

const base = "http://localhost:3000/admin";
const headers = { authorization: "Bearer let-me-in" };

// The OpenAPI document: every route this API serves.
const OpenApi = z.object({
  info: z.object({ title: z.string() }),
  paths: z.record(z.string(), z.object({})),
});
const doc = OpenApi.parse(
  await (await fetch(`${base}/jobs/openapi.json`, { headers })).json(),
);
console.log(`${doc.info.title}: ${Object.keys(doc.paths).length} paths`);

// The live events, as an AsyncAPI document.
const events = await fetch(`${base}/jobs/asyncapi.json`, { headers });
console.log(`asyncapi.json: ${events.status}`);

// The viewer, and the same pages without the header.
const page = await fetch(`${base}/docs`, { headers });
console.log(`viewer: ${page.status}, ${page.headers.get("content-type")}`);
console.log(
  `without the header: ${(await fetch(`${base}/jobs/openapi.json`)).status}`,
);
console.log(`viewer without it: ${(await fetch(`${base}/docs`)).status}`);
