import { BunHttpAdapter } from "@bunnery/common";

export const app = new BunHttpAdapter();

app
  .get("/shops/:shop/loaves/:loaf", (req, res) => {
    res.json({ shop: req.params.shop, loaf: req.params.loaf });
  })
  .setName("loaf");

app
  .get("/shops/:shop", (req, res) => {
    // Links built from the name, never written by hand.
    const { shop } = req.params;
    const rye = app.route("loaf", { shop, loaf: "rye" });
    res.json({ shop, matched: req.route?.path, links: [rye] });
  })
  .setName("shop");

if (import.meta.main) {
  await app.listen(3000);
  console.log(`Listening on ${app.url}`);
}
