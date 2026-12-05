/** Drives the own-stack build in Chrome: search, tabs, theme, sideways scroll, and a moved page. */
import { join } from "node:path";
const dir = join(import.meta.dir, "own/dist");
const server = Bun.serve({ port: 0, async fetch(r) { const p = new URL(r.url).pathname; const f = Bun.file(join(dir, p.endsWith("/") ? p + "index.html" : p)); return (await f.exists()) ? new Response(f) : new Response(Bun.file(join(dir, "404.html")), { status: 404 }); } });
const u = `http://localhost:${server.port}/security/rate-limits/`;
const view = new Bun.WebView({ width: 1280, height: 1000, backend: { type: "chrome", url: false, path: "/usr/bin/google-chrome", argv: ["--ozone-platform=headless", "--disable-gpu", "--no-first-run"] } } as never) as any;
await view.navigate(u); await Bun.sleep(600);
const out: Record<string, unknown> = {};
out.tabs = await view.evaluate(`(()=>{const t=[...document.querySelectorAll('[role=tab]')];const vis=()=>[...document.querySelectorAll('.tab')].filter(p=>!p.hidden).map(p=>p.dataset.title);const a=vis();t[2].click();return [a,vis()]})()`);
await view.evaluate(`document.querySelector('#search').click()`); await Bun.sleep(900);
await view.evaluate(`(()=>{const i=document.querySelector('#find input');i.value='password attempts';i.dispatchEvent(new Event('input'))})()`); await Bun.sleep(1500);
out.search = await view.evaluate(`[...document.querySelectorAll('#find li a')].map(a=>a.getAttribute('href'))`);
out.searchKb = await view.evaluate(`Math.round(performance.getEntriesByType('resource').filter(r=>/pagefind/.test(r.name)).reduce((a,r)=>a+r.encodedBodySize,0)/1024)`);
out.cls = await view.evaluate(`new Promise(d=>{let s=0;new PerformanceObserver(l=>{for(const e of l.getEntries())s+=e.value}).observe({type:'layout-shift',buffered:true});setTimeout(()=>d(s),300)})`);
for (const w of [390, 768, 1440]) { await view.resize(w, 900); await Bun.sleep(150); (out.sideways ??= {} as any)[w] = await view.evaluate(`document.documentElement.scrollWidth-document.documentElement.clientWidth`); }
await view.evaluate(`(()=>{document.querySelector('#find').close()})()`); await view.resize(1280, 1000);
await view.navigate(u.replace("rate-limits", "quick-start")); await Bun.sleep(500);
await view.evaluate(`(()=>{document.documentElement.dataset.theme='dark';document.querySelector('[id*=try-too]').scrollIntoView()})()`); await Bun.sleep(400);
await Bun.write(join(import.meta.dir, "dark.png"), await view.screenshot());
console.log(JSON.stringify(out, null, 1)); view.close(); await server.stop(true); process.exit(0);
