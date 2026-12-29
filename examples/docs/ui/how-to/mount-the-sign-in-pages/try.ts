// What the mounted pages read first: their configuration.
const config = await fetch("http://localhost:3000/auth/config.json");
console.log(
  `Configuration: ${config.status} ${config.headers.get("content-type")}`,
);

// Your page answers at every address under /account.
for (const path of ["/", "/account/sign-in", "/account/sign-up"]) {
  const page = await fetch(`http://localhost:3000${path}`);
  const title = /<title>([^<]*)<\/title>/.exec(await page.text())?.[1];
  console.log(`${path}: ${page.status}, ${title}`);
}
