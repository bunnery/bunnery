// Trust the authority cert.ts made, for this script only.
const ca = await Bun.file("certs/dev-ca.pem").text();

const answer = await fetch("https://localhost:3000/hello", {
  tls: { ca },
});
console.log(answer.status, await answer.text());
