const base = "http://localhost:3000/static";

for (const path of ["/", "/style.css", "/missing.css"]) {
  const response = await fetch(`${base}${path}`);
  const type = response.headers.get("content-type");
  console.log(`${path}: ${response.status} ${type}`);
}

const css = await fetch(`${base}/style.css`);
console.log(css.headers.get("cache-control"));
