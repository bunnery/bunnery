import type { OpenAPIObject } from "@nestjs/swagger";

const base = "http://localhost:3000";

const page = await fetch(`${base}/docs`);
console.log("Docs page:", page.status);

const json = await fetch(`${base}/docs-json`);
const document = (await json.json()) as OpenAPIObject;
console.log("Title:", document.info.title);
const paths = Object.entries(document.paths);
for (const [path, methods] of paths) {
  const verbs = Object.keys(methods);
  console.log(path, verbs.join(", ").toUpperCase());
}
const schemas = document.components?.schemas ?? {};
console.log("Schemas:", Object.keys(schemas).join(", "));
