const site = "http://localhost:3000";

// The first visit: the answer, with its tag.
const first = await fetch(`${site}/products`);
const tag = first.headers.get("etag") ?? "";
console.log(`first: ${first.status}, ${(await first.text()).length} bytes`);
console.log(`weak tag: ${tag.startsWith('W/"')}`);

// A browser that kept the page sends the tag back: 304, no body.
const again = await fetch(`${site}/products`, {
  headers: { "if-none-match": tag },
});
console.log(`again: ${again.status}, ${(await again.text()).length} bytes`);

// A route that turned its tag off.
const now = await fetch(`${site}/products/now`);
console.log(`/products/now etag: ${now.headers.get("etag")}`);
