const site = "http://127.0.0.1:3000";

for (const path of ["/", "/index.html", "/api/time", "/nope.png"]) {
  const response = await fetch(site + path);
  const type = response.headers.get("Content-Type");
  console.log(path, response.status, type);
}
