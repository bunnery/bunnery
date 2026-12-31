import { generateOpenApi } from "@bunnery/common/lib/docs";
import { z } from "zod";
import { app } from "./server";

async function show(answer: Response) {
  const where = answer.headers.get("location");
  const text = await answer.text();
  const after = where ? ` (location ${where})` : "";
  console.log(`${answer.status} ${text}${after}`);
}

const json = { "content-type": "application/json" };
function add(title: string) {
  const body = JSON.stringify({ title });
  const init = { method: "POST", headers: json, body };
  return app.fetch("/books", init);
}

await show(await add("Persuasion"));
await show(await add("Persuasion"));
await show(await add(""));
await show(await app.fetch("/books/persuasion"));
await show(await app.fetch("/books/lady-susan"));

// The API document lists each status, from the same table.
const info = { title: "Shelf", version: "1.0.0" };
const { document } = generateOpenApi(app, info);
// Read the part we print with a schema: the statuses.
const Statuses = z.record(z.string(), z.object({}));
const Operation = z.object({ responses: Statuses });
const Paths = z.record(z.string(), z.record(z.string(), Operation));
const paths = Paths.parse(document.paths);
for (const [path, verbs] of Object.entries(paths)) {
  for (const [verb, operation] of Object.entries(verbs)) {
    const codes = Object.keys(operation.responses);
    const name = `${verb.toUpperCase()} ${path}`;
    console.log(`${name}: ${codes.join(", ")}`);
  }
}
