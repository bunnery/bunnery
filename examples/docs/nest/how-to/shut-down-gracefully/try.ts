const url = "http://localhost:3000/report";

const server = Bun.spawn(["bun", "main.ts"]);
const output = server.stdout.getReader();
const decoder = new TextDecoder();

/** Prints the server's next line of output. */
async function serverSays() {
  const { value } = await output.read();
  console.log("Server:", decoder.decode(value).trim());
}

await serverSays(); // listening
const inFlight = fetch(url); // takes half a second
await serverSays(); // building the report
server.kill("SIGTERM"); // what a host sends to stop an app
await Bun.sleep(100);

const late = await fetch(url);
console.log("During the stop:", late.status);
const first = await inFlight;
console.log("In flight:", first.status, await first.text());

await server.exited;
console.log("Stopped by", server.signalCode);
