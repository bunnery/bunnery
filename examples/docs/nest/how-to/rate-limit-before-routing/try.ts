const site = "http://localhost:3000";

// Seven requests, most of them to paths that do not exist.
const paths = [
  "/hello",
  "/wp-login.php",
  "/.env",
  "/admin",
  "/hello",
  "/hello",
  "/x",
];
for (const path of paths) {
  const answer = await fetch(`${site}${path}`);
  const wait = answer.headers.get("retry-after");
  console.log(
    `${path} → ${answer.status}${wait === null ? "" : ", retry after a while"}`,
  );
}

// The refusal is a problem document.
const refused = await fetch(`${site}/hello`);
console.log(refused.headers.get("content-type"));
