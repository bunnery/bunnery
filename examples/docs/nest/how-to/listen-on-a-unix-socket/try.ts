// Bun's fetch talks to a unix socket with its unix option. The host in the
// URL is only the name the request gives.
const answer = await fetch("http://localhost/hello", { unix: "app.sock" });
console.log(answer.status, await answer.text());
