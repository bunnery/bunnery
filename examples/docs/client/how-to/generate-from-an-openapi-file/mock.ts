// A stand-in for the bookshop's API, to try the client
// on your own computer.
const book = {
  isbn: "9780141439518",
  title: "Pride and Prejudice",
  author: "Jane Austen",
  year: 1813,
};

const server = Bun.serve({
  port: 3000,
  routes: {
    "/books": () => Response.json([book]),
    "/books/:isbn": (req) =>
      req.params.isbn === book.isbn
        ? Response.json(book)
        : Response.json({ title: "Not found" }, { status: 404 }),
  },
});
console.log(`Mock bookshop on ${server.url}`);
