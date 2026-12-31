import process from "node:process";
import { BunHttpAdapter } from "@bunnery/common";
import welcomePath from "./welcome.txt" with { type: "file" };

const welcome = await Bun.file(welcomePath).text();
const port = Number(process.env.PORT ?? 3000);

const app = new BunHttpAdapter();

app.get("/", (req, res) => {
  res.type("text").send(welcome);
});

await app.listen(port);
console.log(`Listening on ${app.url}`);
