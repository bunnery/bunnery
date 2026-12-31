// A stand-in for a translation service or a CDN: it answers each
// language as JSON, with an ETag, and 304 when nothing has changed.
const french = { "shop.hello": "Bonjour, {name} !" };
const etag = `"fr-1"`;

Bun.serve({
  port: 4000,
  fetch(request) {
    const fresh = request.headers.get("if-none-match") === etag;
    console.log(`GET ${new URL(request.url).pathname}: ${fresh ? 304 : 200}`);
    if (fresh) return new Response(null, { status: 304, headers: { etag } });
    return Response.json(french, { headers: { etag } });
  },
});
console.log("Translations at http://localhost:4000");
