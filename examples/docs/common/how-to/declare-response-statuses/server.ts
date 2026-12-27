import { BunHttpAdapter, reply, returns } from "@bunnery/common";
import { z } from "zod";

const Book = z.object({
  id: z.string(),
  title: z.string(),
});
const Problem = z.object({ error: z.string() });
const NewBook = z.object({ title: z.string().min(1) });

const emma = { id: "emma", title: "Emma" };
const shelf = new Map([[emma.id, emma]]);
function idOf(title: string) {
  return title.toLowerCase().replaceAll(" ", "-");
}

// "error": a body that does not match its status is
// not sent.
export const app = new BunHttpAdapter(0, {
  responseValidation: "error",
});

// Each status the route can answer, with its body.
const created = {
  201: {
    headers: z.object({ location: z.string() }),
    content: { "application/json": Book },
  },
  409: Problem,
  422: Problem,
};

app.post(
  "/books",
  returns(created, (req) => {
    const input = NewBook.safeParse(req.body);
    if (!input.success) {
      return reply(422, { error: "A title is needed" });
    }
    const id = idOf(input.data.title);
    if (shelf.has(id)) {
      return reply(409, { error: `${id} is on the shelf` });
    }
    const book = { id, title: input.data.title };
    shelf.set(id, book);
    const location = `/books/${id}`;
    return reply(201, book, { headers: { location } });
  }),
);

app.get(
  "/books/:id",
  returns({ 200: Book, 404: Problem }, (req) => {
    const book = shelf.get(req.params.id);
    return book ?? reply(404, { error: "No such book" });
  }),
);

if (import.meta.main) {
  await app.listen(3000);
  console.log(`Listening on ${app.url}`);
}
