const base = "http://127.0.0.1:3000";

const first = await fetch(`${base}/prices`);
const etag = first.headers.get("ETag") ?? "";
console.log("first:", first.status, (await first.text()).length, "bytes");
console.log("  ETag:", etag);
console.log("  Cache-Control:", first.headers.get("Cache-Control"));

// The browser asks again, sending the tag it kept.
const again = await fetch(`${base}/prices`, {
  headers: { "If-None-Match": etag },
});
console.log("again:", again.status, (await again.text()).length, "bytes");

// Or with the date it kept.
const since = await fetch(`${base}/prices`, {
  headers: { "If-Modified-Since": "Tue, 01 Dec 2026 09:00:00 GMT" },
});
console.log("since:", since.status);

const me = await fetch(`${base}/me`);
console.log("/me:", me.headers.get("Cache-Control"));

const code = await fetch(`${base}/code`);
const tag = code.headers.get("ETag") ?? "none";
console.log("/code:", code.headers.get("Cache-Control"), tag);
