const base = "http://localhost:3000";

for (const path of ["/prices", "/prices", "/rates/eur", "/rates/eur"]) {
  const answer = await fetch(base + path);
  const cache = answer.headers.get("x-cache") ?? "-";
  console.log(path.padEnd(10), cache.padEnd(4), await answer.text());
  await Bun.sleep(50); // the interceptor stores just after answering
}
