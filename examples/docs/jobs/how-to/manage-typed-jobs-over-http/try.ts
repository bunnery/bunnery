import { z } from "zod";

const url = "http://localhost:3000/admin/jobs/definitions";
const headers = { authorization: "Bearer let-me-in" };

// Each definition's name and options, and its data
// schema as JSON Schema when it has one.
const DataSchema = z.object({ required: z.array(z.string()) });
const Definitions = z.object({
  items: z.array(
    z.object({
      name: z.string(),
      options: z.object({ attempts: z.number().optional() }),
      schema: z.object({ data: DataSchema }).optional(),
    }),
  ),
});

const answer = await (await fetch(url, { headers })).json();
for (const item of Definitions.parse(answer).items) {
  const attempts = item.options.attempts ?? 1;
  const fields = item.schema?.data.required.join(", ");
  console.log(`${item.name}: attempts: ${attempts}, ${fields ?? "-"}`);
}
