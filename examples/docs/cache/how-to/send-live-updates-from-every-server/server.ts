import { Database } from "bun:sqlite";
import { redisBus } from "@bunnery/cache";
import { cacheLiveBus } from "@bunnery/cache/live";
import { BunHttpAdapter } from "@bunnery/common";
import { liveInvalidation } from "@bunnery/common/live";
import { z } from "zod";

const port = Number(Bun.env.PORT ?? 3000);
const url = Bun.env.REDIS_URL ?? "redis://localhost:6379";

// The data every server shares. Here, one SQLite file.
const db = new Database("users.sqlite");
db.run("PRAGMA busy_timeout = 5000");
db.run("CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT)");
db.run("INSERT OR IGNORE INTO users VALUES ('42', 'Ada')");

// Every server on this channel hears every invalidation.
const bus = redisBus({ url, channel: "app:live" });

const app = new BunHttpAdapter();
app.use(
  liveInvalidation(app, {
    authorize: (_req, _res, next) => next(), // a real app checks the user
    bus: cacheLiveBus(bus),
  }),
);

const rename = db.query("UPDATE users SET name = ? WHERE id = ?");
const Rename = z.object({ name: z.string().min(1) });
app
  .patch("/users/:id", (req, res) => {
    const { name } = Rename.parse(req.body);
    rename.run(name, req.params.id);
    res.json({ id: req.params.id, name, by: port });
  })
  // Published on a 2xx, to the browsers of every server.
  .describe({ cache: { invalidates: ["user:{id}"] } });

await app.listen(port);
console.log(`Listening on http://localhost:${port}/`);
