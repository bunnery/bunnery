import { app } from "./server";

const search = { authors: ["Jane Austen"], from: 1816 };
const answer = await app.fetch("/books", {
  method: "QUERY",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(search),
});
console.log(answer.status, await answer.text());

const get = await app.fetch("/books");
console.log("GET", get.status);

const preflight = await app.fetch("/books", {
  method: "OPTIONS",
  headers: {
    Origin: "https://shop.example.com",
    "Access-Control-Request-Method": "QUERY",
  },
});
const methods = preflight.headers.get("access-control-allow-methods");
console.log("preflight", preflight.status, methods);
