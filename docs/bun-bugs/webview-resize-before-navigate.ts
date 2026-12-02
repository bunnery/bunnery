/**
 * `Bun.WebView#resize()` on a Chrome-backed view that has not navigated yet
 * rejects with "'Emulation.setDeviceMetricsOverride' wasn't found"; once
 * the view has navigated, the same call works (oven-sh/bun#49900).
 *
 *   bun docs/bun-bugs/webview-resize-before-navigate.ts
 *
 * Needs Chrome (`BUN_CHROME_PATH`, or one on the PATH); skips with exit 0
 * without one. Exits 1 while the bug is present, 0 once a fresh view resizes.
 */
import process from "node:process";

console.log(`Bun ${Bun.version} (${Bun.revision})`);

let view: Bun.WebView;
try {
  view = new Bun.WebView({ backend: "chrome", width: 1440, height: 900 });
} catch (error) {
  console.log(`no Chrome, skipped: ${String(error)}`);
  process.exit(0);
}
let failed = false;
try {
  await view.resize(375, 812);
  console.log("resize before navigate: ok");
} catch (error) {
  failed = true;
  console.log(`resize before navigate: ${String(error)}`);
}
await view.navigate("data:text/html,<p>hi</p>");
await view.resize(375, 812);
console.log(
  `after navigate, innerWidth = ${await view.evaluate<number>("innerWidth")}`,
);
view.close();
process.exit(failed ? 1 : 0);
