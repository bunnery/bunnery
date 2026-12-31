const site = "http://localhost:3000";

const get = (path: string, agent = "curl/8") =>
  fetch(site + path, { headers: { "User-Agent": agent } });

for (let i = 0; i < 3; i++) {
  const response = await get("/search?q=shoes");
  console.log(`/search: ${response.status}`);
}

const response = await get("/", "sqlmap/1.8");
console.log(`sqlmap on /: ${response.status}`);
