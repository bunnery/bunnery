import { BunHttpAdapter } from "@bunnery/common";
import ejs from "ejs";

const app = new BunHttpAdapter();

// Where the templates are, and which engine reads .ejs files.
app.setBaseViewsDir(`${import.meta.dir}/views`);
app.engine("ejs", (path, data, done) => {
  ejs.renderFile(path, data, done);
});
app.setViewEngine("ejs");
// Shared by every page.
app.setLocal("site", "My Shop");

const products = [
  { name: "Bread", price: "€2.50" },
  { name: "<Milk & honey>", price: "€4.10" },
];

app.get("/products", (req, res) => {
  res.render("products", { title: "Products", products });
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
