/**
 * Can a lock take the whole app out of the document and put it back with
 * unsaved input intact? React keeps rendering into a detached element; what
 * the browser loses (an open modal dialog's top layer, scroll positions) is
 * restored by hand. Run: `bun shield.ts` (needs Chrome).
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const built = await Bun.build({ entrypoints: [join(import.meta.dir, "shield-app.tsx")], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
const script = await built.outputs[0]!.text();
const server = Bun.serve({
  port: 0,
  fetch: (request) => new URL(request.url).pathname === "/app.js"
    ? new Response(script, { headers: { "content-type": "text/javascript" } })
    : new Response('<!doctype html><div id="root"></div><script type="module" src="/app.js"></script>', { headers: { "content-type": "text/html" } }),
});
const view = new Bun.WebView({
  backend: { type: "chrome", url: false, path: process.env.BUN_CHROME_PATH ?? "/usr/bin/google-chrome", argv: ["--use-gl=disabled"] },
  dataStore: { directory: mkdtempSync(join(tmpdir(), "idle-")) },
  width: 900, height: 700,
} as never);
await view.navigate(server.url.href);
await Bun.sleep(500);
const run = (code: string) => view.evaluate<string>(code);
const type = (id: string, text: string) => `{const e=document.getElementById("${id}");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,"${text}");e.dispatchEvent(new Event("input",{bubbles:true}));}`;
const state = `(()=>{const $=(id)=>document.getElementById(id);const d=document.querySelector("dialog");return JSON.stringify({uncontrolled:$("uncontrolled")?.value,controlled:$("controlled")?.value,select:$("select")?.value,scroll:$("scroll")?.scrollTop,rows:document.querySelectorAll(".row").length,dialogOpen:d?.open,modal:d?.matches(":modal"),closeFired:window.closed===true})})()`;
await run(`(()=>{${type("uncontrolled", "draft one")}${type("controlled", "draft two")}document.getElementById("select").value="b";document.getElementById("scroll").scrollTop=300;return ""})()`);
console.log("before  ", await run(state));
await run(`(()=>{const s=document.getElementById("stage");window.stage=s;window.modals=[...s.querySelectorAll("dialog:modal")];window.scrolls=[...s.querySelectorAll("*")].filter((e)=>e.scrollTop).map((e)=>[e,e.scrollTop]);s.remove();return ""})()`);
console.log("locked  ", "an address in the page:", await run('String(/\\d+\\.\\d+\\.\\d+\\.\\d+/.test(document.documentElement.innerHTML))'), "| inputs in the page:", await run('String(document.querySelectorAll("input").length)'));
await run(`(()=>{addRow();return ""})()`);
await Bun.sleep(100);
await run(`(()=>{document.getElementById("root").prepend(stage);return ""})()`);
console.log("put back", await run(state));
await run(`(()=>{for(const d of modals){d.removeAttribute("open");d.showModal()}for(const [e,top] of scrolls)e.scrollTop=top;return ""})()`);
console.log("repaired", await run(state));
await run(`(()=>{${type("controlled", "typed after")}return ""})()`);
await Bun.sleep(100);
console.log("React still drives it:", await run('document.getElementById("echo").textContent'));
view.close();
process.exit(0);
