import { z } from "zod";
import { openapi } from "./server";

// Read the parts of the document this file prints.
const Answer = z.object({ description: z.string() });
const Operation = z.object({
  summary: z.string(),
  tags: z.array(z.string()),
  responses: z.record(z.string(), Answer),
  "x-bun-errors": z.array(z.string()).optional(),
});
const Tag = z.object({
  name: z.string(),
  description: z.string().optional(),
});
const Group = z.object({
  name: z.string(),
  tags: z.array(z.string()),
});
const Verbs = z.record(z.string(), Operation);
const Doc = z.object({
  tags: z.array(Tag),
  "x-tagGroups": z.array(Group),
  paths: z.record(z.string(), Verbs),
});

const { document, warnings } = openapi();
const doc = Doc.parse(document);

for (const group of doc["x-tagGroups"]) {
  console.log(`${group.name}: ${group.tags.join(", ")}`);
}
for (const tag of doc.tags) {
  const about = tag.description ?? "(none)";
  console.log(`  ${tag.name}: ${about}`);
}
for (const [path, verbs] of Object.entries(doc.paths)) {
  for (const [verb, op] of Object.entries(verbs)) {
    const route = `${verb.toUpperCase()} ${path}`;
    console.log(`${route}: ${op.summary}`);
    const answers = Object.entries(op.responses);
    for (const [status, { description }] of answers) {
      console.log(`  ${status} ${description}`);
    }
    const codes = op["x-bun-errors"]?.join(", ");
    if (codes) console.log(`  error codes: ${codes}`);
  }
}
console.log(`${warnings.length} warnings`);
