const url = "http://localhost:3000/loaves";

const accepts = [
  "application/json",
  "text/csv",
  "text/html,application/xhtml+xml,*/*;q=0.8",
];

for (const accept of accepts) {
  const answer = await fetch(url, { headers: { accept } });
  const type = answer.headers.get("content-type");
  console.log(`${answer.status} ${type}`);
  console.log(await answer.text());
}

// A format the route does not offer.
const png = { accept: "image/png" };
const refused = await fetch(url, { headers: png });
console.log(refused.status, await refused.text());
console.log("Vary:", refused.headers.get("vary"));
