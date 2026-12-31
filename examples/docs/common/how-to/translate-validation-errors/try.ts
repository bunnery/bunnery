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

type Params = Record<string, string | number | boolean>;

// Reads a parsed reply's issues, keeping only what this page uses.
function readIssues(reply: unknown): ValidationIssue[] {
  if (typeof reply !== "object" || reply === null || !("issues" in reply))
    return [];
  const list: unknown[] = Array.isArray(reply.issues) ? reply.issues : [];
  return list.flatMap((item): ValidationIssue[] => {
    if (typeof item !== "object" || item === null) return [];
    const text = (name: string): string | undefined => {
      const value: unknown = Reflect.get(item, name);
      return typeof value === "string" ? value : undefined;
    };
    const path = text("path");
    const message = text("message");
    if (path === undefined || message === undefined) return [];
    const params: Params = {};
    const given: unknown = Reflect.get(item, "params");
    if (typeof given === "object" && given !== null) {
      for (const name of Object.keys(given)) {
        const value: unknown = Reflect.get(given, name);
        if (
          typeof value === "string" ||
          typeof value === "number" ||
          typeof value === "boolean"
        )
          params[name] = value;
      }
    }
    return [
      {
        target: text("target") ?? "body",
        path,
        message,
        keyword: text("keyword"),
        params: "params" in item ? params : undefined,
      },
    ];
  });
}

async function signUp(body: object) {
  const answer = await fetch("http://127.0.0.1:3000/sign-up", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  console.log(answer.status);
  for (const issue of readIssues(await answer.json())) {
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
