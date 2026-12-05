/**
 * Prototype of the gate's check: follows a page as a reader would. It writes
 * each titled code block to a folder, runs each `bun <file>` command, and
 * compares what is printed with the "You should see" block after it.
 *   bun run-page.ts <page.mdx> <folder with node_modules>
 */
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
const [page, home] = process.argv.slice(2);
const dir = join(home, ".page-run");
await rm(dir, { recursive: true, force: true });
await mkdir(dir);
const port = String(await (async () => { const s = Bun.serve({ port: 0, fetch: () => new Response() }); const p = s.port; await s.stop(true); return p; })());
const text = await Bun.file(page).text();
const blocks = [...text.matchAll(/^```(\w+)([^\n]*)\n([\s\S]*?)^```$/gm)].map((m) => ({ lang: m[1], title: /title="([^"]+)"/.exec(m[2])?.[1] ?? "", code: m[3] }));
// The page says 3000; two runs must not fight over it.
for (const b of blocks) if (b.lang === "ts" && b.title) await Bun.write(join(dir, b.title), b.code.replaceAll("3000", port));
const running: Bun.Subprocess[] = [];
let failed = 0, checked = 0;
for (let i = 0; i < blocks.length - 1; i++) {
  const file = /^bun (\S+\.ts)\n$/.exec(blocks[i].code)?.[1];
  if (blocks[i].lang !== "sh" || !file || blocks[i + 1].title !== "You should see") continue;
  const want = blocks[i + 1].code.trimEnd().replaceAll("3000", port);
  const child = Bun.spawn(["bun", file], { cwd: dir, stdout: "pipe", stderr: "inherit" });
  running.push(child);
  let got = "";
  const reader = child.stdout.getReader(), end = Date.now() + 10_000;
  while (got.trimEnd().length < want.length && Date.now() < end) {
    const part = await reader.read();
    if (part.done) break;
    got += new TextDecoder().decode(part.value);
  }
  checked++;
  if (got.trimEnd() === want) console.log(`ok    bun ${file}`);
  else { failed++; console.log(`FAIL  bun ${file}\n  page says: ${JSON.stringify(want)}\n  it prints: ${JSON.stringify(got)}`); }
}
for (const c of running) c.kill();
await rm(dir, { recursive: true, force: true });
if (checked === 0) console.log("FAIL  nothing on the page was run");
process.exit(failed > 0 || checked === 0 ? 1 : 0);
