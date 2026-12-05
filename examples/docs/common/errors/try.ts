const paths = ["/books/1", "/books/2", "/crash", "/nowhere"];

for (const path of paths) {
  const url = `http://127.0.0.1:3000${path}`;
  const response = await fetch(url);
  const body = await response.text();
  console.log(path, response.status, body);
}
