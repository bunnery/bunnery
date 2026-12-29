const url = "http://localhost:3000/i18n/fr.json";
const signedIn = { cookie: "session=demo-session-not-a-real-one" };

const first = await fetch(url, { headers: signedIn });
const etag = first.headers.get("etag") ?? "";
console.log(first.status, first.headers.get("cache-control"));
console.log(await first.text());

// The page asks again with the ETag it has: nothing changed, no body.
const again = await fetch(url, {
  headers: { ...signedIn, "if-none-match": etag },
});
console.log(again.status);

// Not signed in.
const anonymous = await fetch(url);
console.log(anonymous.status, anonymous.headers.get("content-type"));
