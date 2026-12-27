import { BunHttpAdapter } from "@bunnery/common";

const app = new BunHttpAdapter();

app.get("/", (_req, res) => {
  res.send("Fresh bread at nine");
});

app.get("/broken", () => {
  throw new Error("The oven is cold");
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
