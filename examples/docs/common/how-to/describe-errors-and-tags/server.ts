import { BunHttpAdapter, validate } from "@bunnery/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { z } from "zod";

const User = z.object({ id: z.string(), name: z.string() });
const Order = z.object({ id: z.string(), total: z.number() });
const Problem = z.object({
  code: z.string(),
  error: z.string(),
});
const ById = z.object({ id: z.string().min(1) });

const users = new Map([["7", { id: "7", name: "Ada" }]]);

export const app = new BunHttpAdapter();

app
  .get(
    "/users/:id",
    validate({ params: ById }, { responses: { 200: User, 404: Problem } }),
    (req, res) => {
      const user = users.get(req.params.id);
      if (user) return res.json(user);
      const problem = { code: "NOT_FOUND", error: "No such user" };
      return res.status(404).json(problem);
    },
  )
  .describe({
    summary: "Read one user",
    description: "Reads the user with this `id`.",
    tags: ["Users"],
    responses: {
      404: {
        description: "No user has this id",
        schema: Problem,
      },
    },
    errors: ["NOT_FOUND"],
  });

app
  .get("/orders", (req, res) => res.json([]))
  .describe({
    summary: "List the orders",
    tags: ["Orders"],
    responses: {
      200: z.array(Order),
      401: { description: "Not signed in", schema: Problem },
    },
    errors: ["SIGN_IN_FIRST"],
  });

app
  .get("/health", (req, res) => res.send("ok"))
  .describe({
    summary: "Is the API up?",
    tags: ["Health"],
    responses: {
      200: {
        description: "The API is up",
        mediaType: "text/plain",
        schema: z.literal("ok"),
      },
    },
  });

// Each tag's description, and the sections above the tags.
const info = {
  title: "Shop",
  version: "1.0.0",
  tags: {
    Users: { description: "People who buy" },
    Orders: { description: "What they bought" },
  },
  tagGroups: [{ name: "Store", tags: ["Users", "Orders"] }],
};
export const openapi = () => generateOpenApi(app, info);

if (import.meta.main) {
  await app.listen(3000);
  console.log(`Listening on ${app.url}`);
}
