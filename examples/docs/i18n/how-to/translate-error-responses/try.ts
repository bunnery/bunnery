import { z } from "zod";

const Problem = z.object({
  code: z.string(),
  title: z.string(),
  detail: z.string().optional(),
});

/** Asks as a browser set to `language` would, and prints the error. */
async function ask(method: string, path: string, language: string) {
  const answer = await fetch(`http://localhost:3000${path}`, {
    method,
    headers: { "accept-language": language },
  });
  const problem = Problem.parse(await answer.json());
  const lang = answer.headers.get("content-language");
  console.log(`${method} ${path} (${language}) → ${answer.status} ${lang}`);
  console.log(`  ${problem.code}: ${problem.title}. ${problem.detail ?? ""}`);
}

await ask("GET", "/orders/42", "en");
await ask("GET", "/orders/42", "fr");
await ask("POST", "/basket", "fr-CA");
await ask("GET", "/teapot", "fr");
