const site = "http://localhost:3000";
const search = { words: ["red"], maxPrice: 5000 };

// Send the method upper-case: "QUERY".
const found = await fetch(`${site}/products/search`, {
  method: "QUERY",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(search),
});
console.log("QUERY /products/search", found.status, await found.text());

// A QUERY route answers QUERY only.
const asGet = await fetch(`${site}/products/search`);
console.log("GET /products/search", asGet.status);

const stock = await fetch(`${site}/stock`, {
  method: "QUERY",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ name: "red umbrella" }),
});
console.log("QUERY /stock", stock.status, await stock.text());

// A body the schema refuses.
const refused = await fetch(`${site}/products/search`, {
  method: "QUERY",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ words: [] }),
});
console.log("QUERY /products/search with no words", refused.status);
