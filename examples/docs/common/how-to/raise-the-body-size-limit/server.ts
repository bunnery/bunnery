import { BunHttpAdapter, requestParsing } from "@bunnery/common";

const app = new BunHttpAdapter(0, {
  request: {
    parseBody: { maxContentLength: "100kb" },
    deferBody: true,
  },
});

app.use("/import", requestParsing({ parseBody: { maxContentLength: "20mb" } }));

app.post("/notes", (req, res) => {
  res.json({ saved: true });
});

app.post("/import", (req, res) => {
  const rows = (req.body as { rows: unknown[] }).rows;
  res.json({ imported: rows.length });
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
