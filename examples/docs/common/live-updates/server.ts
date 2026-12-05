import { BunHttpAdapter, createSseChannel } from "@kingsleyweb/bun-common";

let goals = 0;

const scores = createSseChannel({
  initial: () => [{ event: "score", data: { goals } }],
});

const app = new BunHttpAdapter();

app.get("/", async (req, res) => {
  await res.sendFile("scores.html", { root: import.meta.dir });
});

app.get("/scores", scores.handler());

app.post("/goal", (req, res) => {
  goals += 1;
  const event = { event: "score", data: { goals } };
  const reached = scores.send(event);
  res.json({ goals, reached });
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
