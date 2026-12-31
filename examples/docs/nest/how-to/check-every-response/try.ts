for (const path of ["/account", "/old-account", "/leave", "/missing"]) {
  const answer = await fetch(`http://localhost:3000${path}`, {
    redirect: "manual",
  });
  const where = answer.headers.get("location") ?? "-";
  const nosniff = answer.headers.get("x-content-type-options");
  console.log(`${path} → ${answer.status}, location ${where}, ${nosniff}`);
}
