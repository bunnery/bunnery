import { BunHttpAdapter } from "@bunnery/common";

interface Loaf {
  name: string;
  left: number;
}

const loaves: Loaf[] = [
  { name: "rye", left: 4 },
  { name: "sourdough", left: 0 },
];

// Built once: the same list in each format.
const line = (l: Loaf) => `${l.name},${l.left}`;
const item = (l: Loaf) => `<li>${l.name}: ${l.left}</li>`;
const csv = ["name,left", ...loaves.map(line)].join("\n");
const rows = loaves.map(item).join("");
const html = `<ul>${rows}</ul>`;
const formats = "Ask for JSON, CSV or HTML\n";

const app = new BunHttpAdapter();

app.get("/loaves", (_req, res) => {
  res.format({
    json: (_q, r) => r.json(loaves),
    csv: (_q, r) => r.send(`${csv}\n`),
    html: (_q, r) => r.send(html),
    // Anything else: say which formats there are.
    default: (_q, r) => r.status(406).send(formats),
  });
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
