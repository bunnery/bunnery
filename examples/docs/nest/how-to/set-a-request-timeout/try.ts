for (const path of ["/fast", "/stuck", "/upstream"]) {
  const started = performance.now();
  const answer = await fetch(`http://localhost:3000${path}`);
  const body = await answer.text();
  const seconds = (performance.now() - started) / 1000;
  console.log(path, answer.status, body);
  const retry = answer.headers.get("retry-after");
  if (retry) console.log(`  retry-after: ${retry}`);
  console.log(`  after ${seconds.toFixed(0)} s`);
}
