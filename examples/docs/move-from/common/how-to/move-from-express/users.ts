import { BunRouter } from "@bunnery/common";

// Was: const users = express.Router();
export const users = new BunRouter();

const names = new Map([["7", "Ada"]]);

users.get("/:id", (req, res) => {
  const name = names.get(req.params.id);
  if (!name) return res.status(404).json({ error: "not found" });
  res.json({ id: req.params.id, name });
});

users.post("/", (req, res) => {
  const { name } = req.body as { name: string };
  const id = String(names.size + 1);
  names.set(id, name);
  res.status(201).location(`/api/users/${id}`).json({ id, name });
});
