import { BunHttpAdapter } from "@kingsleyweb/bun-common";

const app = new BunHttpAdapter();

// {} keeps every setting at its default.
app.useStaticAssets(`${import.meta.dir}/public`, {});

app.get("/api/time", (req, res) => {
  res.json({ open: true });
});

await app.listen(3000);
console.log(`Open ${app.url} in your browser`);
