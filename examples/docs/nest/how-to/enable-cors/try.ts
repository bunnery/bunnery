const url = "http://localhost:3000/orders";

/** Asks first, as a browser does before a cross-site POST. */
async function preflight(origin: string) {
  const answer = await fetch(url, {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type",
    },
  });
  const allowed = answer.headers.get("access-control-allow-origin");
  console.log(origin, answer.status, "allowed:", allowed);
}

await preflight("https://shop.example.com");
await preflight("https://evil.example.net");

const answer = await fetch(url, {
  headers: { Origin: "https://shop.example.com" },
});
const cookies = "access-control-allow-credentials";
console.log("GET", answer.status, await answer.text());
console.log("  cookies:", answer.headers.get(cookies));
