const url = "http://localhost:3000/login";

for (let attempt = 1; attempt <= 5; attempt++) {
  const response = await fetch(url, { method: "POST" });
  const said = `${response.status} ${response.statusText}`;
  console.log(`Attempt ${attempt}: ${said}`);
}

const last = await fetch(url, { method: "POST" });
console.log(await last.text());
