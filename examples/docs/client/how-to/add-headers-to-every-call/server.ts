import { BunHttpAdapter } from "@bunnery/common";

export const app = new BunHttpAdapter();

// Shows which headers arrived.
app.get("/orders/:id", (req, res) => {
  const app = req.get("x-app");
  const id = req.get("x-request-id") ? "set" : "missing";
  console.log(`server: x-app ${app}, x-request-id ${id}`);
  // version-traceid-spanid-flags: send back the trace id.
  const [, trace = ""] = (req.get("traceparent") ?? "").split("-");
  res.json({ id: req.params.id, trace });
});
