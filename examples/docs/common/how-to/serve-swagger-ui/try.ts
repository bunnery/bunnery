const base = "http://127.0.0.1:3000/docs";

const json = await fetch(`${base}/openapi.json`);
const spec = (await json.json()) as { paths: object };
console.log("openapi.json:", json.status, Object.keys(spec.paths));

const page = await fetch(base);
const html = await page.text();
const script = /src="([^"]+)"/.exec(html)?.[1] ?? "";
console.log("page:", page.status, page.headers.get("Content-Type"));
console.log("loads:", new URL(script).pathname);
