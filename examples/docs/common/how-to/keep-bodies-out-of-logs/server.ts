import { BunHttpAdapter, consoleSink, createLogger } from "@bunnery/common";

export const app = new BunHttpAdapter();
// JSON lines, as a log service reads them. The fixed time keeps
// this page's output the same on every run.
app.setLogger(
  createLogger({
    sink: consoleSink({ format: "json" }),
    time: () => 0,
  }),
);

app.post("/sign-in", (req, res) => {
  res.json({ ok: true });
});
