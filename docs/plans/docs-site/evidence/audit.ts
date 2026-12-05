/**
 * Serves a built site from a plain `Bun.serve` (files only: no rewrites, no
 * host rules) and measures what a reader gets.
 *   bun audit.ts <dist> [--shots <dir>] <path>...
 */
import { join } from "node:path";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
const [dir, ...rest] = process.argv.slice(2);
const shots = rest[0] === "--shots" ? (rest.shift(), rest.shift()) : undefined;
const log: { path: string; type: string; gz: number; status: number }[] = [];
const server = Bun.serve({
  port: 0,
  async fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname);
    let file = Bun.file(join(dir, path.endsWith("/") ? path + "index.html" : path));
    let status = 200;
    if (!(await file.exists())) {
      if (!path.endsWith("/") && (await Bun.file(join(dir, path, "index.html")).exists())) return new Response(null, { status: 301, headers: { location: path + "/" } });
      file = Bun.file(join(dir, "404.html")); status = 404;
    }
    const bytes = new Uint8Array((await file.exists()) ? await file.arrayBuffer() : new ArrayBuffer(0));
    const packed = /woff|png|wasm|pf_/.test(path) ? bytes.length : Bun.gzipSync(bytes).length;
    log.push({ path, type: file.type, gz: packed, status });
    return new Response(bytes, { status, headers: { "content-type": file.type } });
  },
});
const base = `http://localhost:${server.port}`;
const strip = (h: string) => h.replace(/<(script|style)[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, "").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&#x3C;|&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ");
const kb = (n: number) => +(n / 1024).toFixed(1);
const must: Record<string, string[]> = { "quick-start": ["tries thousands of passwords", "createSecurity", "Attempt 4: 429"], "rate-limits": ["ticket machine", "installSecurity(app, security)", "SecurityModule.forRoot", "Who is asking?"] };
for (const path of rest) {
  const html = await (await fetch(base + path)).text();
  const text = strip(html);
  const get = (re: RegExp) => re.exec(html)?.[1] ?? null;
  log.length = 0;
  const profile = join(tmpdir(), `docs-site-audit-${process.pid}`);
  // Networkidle-ish: virtual time lets every deferred script run.
  const chrome = Bun.spawn(["google-chrome", "--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${profile}`, "--virtual-time-budget=6000", "--dump-dom", base + path], { stdout: "ignore", stderr: "ignore" });
  await chrome.exited;
  const seen = [...new Map(log.map((l) => [l.path, l])).values()].filter((l) => !/favicon/.test(l.path));
  const sum = (re: RegExp) => kb(seen.filter((l) => re.test(l.type)).reduce((a, l) => a + l.gz, 0));
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*ld\+json)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n");
  console.log(JSON.stringify({
    path, htmlGz: kb(Bun.gzipSync(new TextEncoder().encode(html)).length), jsGz: sum(/javascript/), inlineJsGz: kb(Bun.gzipSync(new TextEncoder().encode(inline)).length), cssGz: sum(/css/), fontKb: sum(/font/), totalKb: kb(seen.reduce((a, l) => a + l.gz, 0)), requests: seen.length, notFound: seen.filter((l) => l.status === 404).map((l) => l.path),
    textInHtml: Object.fromEntries((must[path.replaceAll("/", " ").trim().split(" ").pop()!] ?? []).map((m) => [m, text.includes(m)])),
    title: get(/<title[^>]*>([^<]*)/), description: !!get(/name="description" content="([^"]+)/), canonical: get(/rel="canonical" href="([^"]+)/), ogImage: get(/property="og:image" content="([^"]+)/), twitter: !!get(/name="twitter:card" content="([^"]+)/), ldJson: [...html.matchAll(/"@type":"(TechArticle|BreadcrumbList)"/g)].map((m) => m[1]), h1: (html.match(/<h1[\s>]/g) ?? []).length,
  }, null, 1));
  if (shots) {
    await mkdir(shots, { recursive: true });
    for (const w of [390, 1440]) {
      const s = Bun.spawn(["google-chrome", "--headless=new", "--disable-gpu", "--hide-scrollbars", `--user-data-dir=${profile}`, `--window-size=${w},${w === 390 ? 2400 : 1500}`, "--virtual-time-budget=4000", `--screenshot=${join(shots, path.replaceAll("/", "_") + w + ".png")}`, base + path], { stdout: "ignore", stderr: "ignore" });
      await s.exited;
    }
  }
}
const miss = await fetch(base + "/no/such/page"); const bodyOf404 = strip(await miss.text()).slice(0, 80);
console.log(JSON.stringify({ missing: miss.status, body404: bodyOf404, sitemap: (await fetch(base + "/sitemap.xml")).status, sitemapIndex: (await fetch(base + "/sitemap-index.xml")).status, robots: (await fetch(base + "/robots.txt")).status, llms: (await fetch(base + "/llms.txt")).status }));
await rm(join(tmpdir(), `docs-site-audit-${process.pid}`), { recursive: true, force: true });
await server.stop(true);
