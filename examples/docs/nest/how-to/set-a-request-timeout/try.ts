for (const path of ["/fast", "/stuck"]) {
  const started = performance.now();
  const answer = await fetch(`http://localhost:3000${path}`);
  await answer.text();
  const seconds = (performance.now() - started) / 1000;
  const type = answer.headers.get("content-type");
  console.log(path, answer.status, type);
  console.log(`  after ${seconds.toFixed(0)} s`);
}
