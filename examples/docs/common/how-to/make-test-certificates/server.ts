import { BunHttpAdapter } from "@bunnery/common";
import { mtls } from "@bunnery/common/mtls";

// The files bunnery-tls wrote, read once at start.
const read = (name: string) => Bun.file(`certs/${name}`).text();
const tls = mtls({
  cert: await read("localhost.pem"),
  key: await read("localhost.key"),
  // Only clients with a certificate from this CA connect.
  clientCa: await read("ca.pem"),
});

const app = new BunHttpAdapter(0, { server: { tls } });
app.get("/hello", (_req, res) => {
  res.send("Hello, verified client");
});

await app.listen(3000, "127.0.0.1");
console.log(`Listening on https://localhost:${app.listeningPort}`);
