import { cache } from "./cache";

await cache.delete("report:today");

// Three processes ask for the report at the same moment.
const runs = [1, 2, 3].map(async () => {
  const child = Bun.spawn(["bun", "build.ts"], { stdout: "pipe" });
  return (await new Response(child.stdout).text()).trim();
});
const lines = (await Promise.all(runs)).sort();
for (const line of lines) console.log(line);

await cache.close();
