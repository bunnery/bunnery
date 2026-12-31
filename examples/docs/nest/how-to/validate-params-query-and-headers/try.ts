import { z } from "zod";

const base = "http://localhost:3000/shops";

/** One problem in a refused request. */
const Refusal = z.object({
  issues: z.array(
    z.object({ target: z.string(), path: z.string(), message: z.string() }),
  ),
});

/** Searches, and prints the answer or each problem. */
async function search(path: string, headers: Record<string, string>) {
  const answer = await fetch(`${base}${path}`, { headers });
  if (answer.ok) {
    console.log(answer.status, await answer.text());
    return;
  }
  const { issues } = Refusal.parse(await answer.json());
  console.log(answer.status);
  for (const { target, path, message } of issues) {
    console.log(`  ${target} ${path}: ${message}`);
  }
}

const v2 = { "x-api-version": "2" };
await search("/books/search?q=hobbit&page=2", v2);
await search("/books/search?q=hobbit", {
  ...v2,
  cookie: "currency=USD",
});
await search("/Books!/search?q=h&page=0", { "x-api-version": "9" });
