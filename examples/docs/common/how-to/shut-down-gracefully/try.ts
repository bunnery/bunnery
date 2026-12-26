const url = "http://127.0.0.1:3000/report";
const server = Bun.spawn(["bun", "server.ts"], {
  stdout: "pipe",
});
const lines = server.stdout.getReader();
const decoder = new TextDecoder();
const first = await lines.read();
console.log(decoder.decode(first.value).trim());

const report = fetch(url);
await Bun.sleep(200);
server.kill("SIGTERM");

const answer = await report;
console.log("Report:", answer.status, await answer.text());

let said = "";
let chunk = await lines.read();
while (!chunk.done) {
  said += decoder.decode(chunk.value);
  chunk = await lines.read();
}
console.log(said.trim());
console.log("Exit code:", await server.exited);

const late = await fetch(url).then(
  (r) => r.status,
  () => "refused",
);
console.log("A request after:", late);
