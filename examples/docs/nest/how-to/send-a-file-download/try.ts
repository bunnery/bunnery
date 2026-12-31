const base = "http://localhost:3000/reports";

for (const path of ["/sales", "/terms", "/latest"]) {
  const answer = await fetch(base + path, { redirect: "manual" });
  console.log(path, answer.status);
  for (const name of ["content-type", "content-disposition"]) {
    console.log(`  ${name}: ${answer.headers.get(name)}`);
  }
  if (answer.status === 302) {
    console.log(`  location: ${answer.headers.get("location")}`);
  } else {
    console.log(await answer.text());
  }
}
