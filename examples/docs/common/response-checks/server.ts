import {
  BunHttpAdapter,
  ResponseValidationError,
  validate,
} from "@bunnery/common";
import { z } from "zod";

// What the database hands back: more than any caller should see.
const rows = new Map([
  [
    "7",
    {
      id: "7",
      name: "Ada",
      email: "ada@example.com",
      passwordHash: "$argon2id$v=19$replace-me",
    },
  ],
]);

// What the API promises to send.
const PublicUser = z.object({ id: z.string(), name: z.string() });
const NotFound = z.object({ error: z.literal("not_found") });

const checks = validate(
  { params: z.object({ id: z.string() }) },
  {
    responses: { 200: PublicUser, 404: NotFound },
    // Send only the keys the schema names.
    responseOutput: "parsed",
    // Refuse an answer that does not match.
    responseValidation: "error",
  },
);

const app = new BunHttpAdapter();

app.get("/users/:id", checks, (req, res) => {
  const row = rows.get(req.params.id);
  if (!row) return res.status(404).json({ error: "not_found" });
  res.json(row);
});

// A mistake TypeScript cannot see: an entry an older version
// of the app cached, from before users had a name.
const cached = '{"id":"7"}';
app.get("/broken/:id", checks, (req, res) => {
  res.json(JSON.parse(cached) as { id: string; name: string });
});

app.setErrorHandler((err, req, res) => {
  if (err instanceof ResponseValidationError) {
    // For you, in the log: what was wrong.
    console.error(`${req.path}: ${err.message}`);
  }
  // For the caller: nothing about it.
  res.status(500).json({ error: "internal" });
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
