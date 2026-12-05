const paths = [
  "/",
  "/books/42",
  "/search?q=bun&page=2",
  "/files/photos/cat.jpg",
  "/admin/stats",
  "/nowhere",
];

for (const path of paths) {
  const url = `http://127.0.0.1:3000${path}`;
  const response = await fetch(url);
  const body = await response.text();
  console.log(path, response.status, body);
}
