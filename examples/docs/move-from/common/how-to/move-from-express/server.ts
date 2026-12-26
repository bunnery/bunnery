import type { RouterErrorMiddlewareHandler } from "@bunnery/common";
import { BunHttpAdapter, cors } from "@bunnery/common";
import { users } from "./users";

// Was: const app = express();
// Bodies are parsed for you: no express.json() needed.
const app = new BunHttpAdapter();

app.use(cors({ origin: "https://shop.example.com" }));

app.use((req, res, next) => {
  res.set("X-Powered-By", "my-shop");
  next();
});

app.use("/api/users", users);

app.use(((err, req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: "internal" });
}) satisfies RouterErrorMiddlewareHandler);

// Was: app.listen(3000, () => …)
await app.listen(3000);
console.log(`Listening on ${app.url}`);
