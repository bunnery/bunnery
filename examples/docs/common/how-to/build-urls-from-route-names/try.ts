import { app } from "./server";

console.log(app.route("shop", { shop: "mill-lane" }));
const spaced = { shop: "mill lane", loaf: "rye & seeds" };
console.log(app.route("loaf", spaced));

const answer = await app.fetch("/shops/mill-lane");
console.log(await answer.text());

try {
  app.route("loaf", { shop: "mill-lane" });
} catch (error) {
  console.log(String(error));
}
