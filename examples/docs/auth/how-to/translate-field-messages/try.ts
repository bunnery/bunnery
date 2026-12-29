import { z } from "zod";

const url = "http://localhost:3000/api/auth/sign-up/email";

// One wrong field, as the answer names it.
const Wrong = z.object({
  name: z.string(),
  message: z.string(),
  keyword: z.string(),
  key: z.string().optional(),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});
const Refused = z.object({ fields: z.array(Wrong) });

// A client's own French, by key: the rule's values fill the arguments.
const french: Record<string, string> = {
  "app.fields.companyTooLong": "{limit} caractères au plus.",
};

function word(field: z.infer<typeof Wrong>): string {
  const text = field.key === undefined ? undefined : french[field.key];
  if (text === undefined) return field.message;
  return text.replace(/\{(\w+)\}/g, (_, name: string) =>
    String(field.params?.[name] ?? `{${name}}`),
  );
}

const response = await fetch(url, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    name: "Ada",
    email: "ada@example.com",
    password: "correct horse battery staple",
    company: "x".repeat(41),
    seats: 900,
  }),
});
const { fields } = Refused.parse(await response.json());
console.log(`Refused: ${response.status}`);
for (const field of fields) {
  console.log(`  ${field.name} (${field.keyword}): ${field.message}`);
  console.log(
    `    key ${field.key ?? "none"}, ${JSON.stringify(field.params)}`,
  );
  console.log(`    in French: ${word(field)}`);
}
