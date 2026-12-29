import type { ValidationIssue } from "@bunnery/common";

// One sentence per rule. {limit}, {format} and {type} come from the issue's params.
const french: Record<string, string> = {
  required: "Ce champ est obligatoire.",
  type: "Ce champ doit être de type {type}.",
  maxLength: "Au plus {limit} caractères.",
  minimum: "La valeur minimale est {limit}.",
  format: "Le format attendu est {format}.",
  enum: "Choisissez une des valeurs proposées.",
};

function translate(issue: ValidationIssue): string {
  const sentence =
    issue.keyword === undefined ? undefined : french[issue.keyword];
  if (sentence === undefined) return issue.message; // no sentence: the English
  return sentence.replace(/\{(\w+)\}/g, (whole, name: string) =>
    String(issue.params?.[name] ?? whole),
  );
}

function isIssue(value: unknown): value is ValidationIssue {
  return (
    typeof value === "object" &&
    value !== null &&
    "path" in value &&
    "message" in value
  );
}

async function signUp(body: object) {
  const answer = await fetch("http://127.0.0.1:3000/sign-up", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const reply: unknown = await answer.json();
  console.log(answer.status);
  if (typeof reply !== "object" || reply === null || !("issues" in reply))
    return;
  const issues = Array.isArray(reply.issues) ? reply.issues : [];
  for (const issue of issues.filter(isIssue)) {
    console.log(
      `  ${issue.path}: ${issue.keyword} ${JSON.stringify(issue.params ?? {})}`,
    );
    console.log(`    ${translate(issue)}`);
  }
}

await signUp({ name: "Ada", email: "ada@example.com", age: 36, plan: "pro" });
await signUp({
  name: "Ada Lovelace-Byron",
  email: "ada",
  age: 9,
  plan: "gold",
});
await signUp({ email: "ada@example.com", age: "36", plan: "free" });
