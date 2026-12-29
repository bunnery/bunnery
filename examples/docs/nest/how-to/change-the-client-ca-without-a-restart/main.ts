import "reflect-metadata";
import process from "node:process";
import { mtls, rotateListener } from "@bunnery/common/mtls";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

/** The listener's TLS, with the client CA as certs/clients-ca.pem holds it now. */
async function tls() {
  return mtls({
    cert: await Bun.file("certs/server.pem").text(),
    key: await Bun.file("certs/server-key.pem").text(),
    clientCa: await Bun.file("certs/clients-ca.pem").text(),
  });
}

const adapter = new BunHttpAdapter(0, {
  // reusePort lets a second listener bind the same port during a rotation.
  server: { reusePort: true, tls: await tls() },
});
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
await app.listen(3000);
console.log(`Listening on https://localhost:${adapter.listeningPort}`);

// On SIGHUP, read the client CA again and move the listener to it.
await Bun.write("app.pid", String(process.pid));
process.on("SIGHUP", () => {
  void tls()
    .then((next) => rotateListener(adapter, next))
    .then(() =>
      console.log(`client CA changed, still on port ${adapter.listeningPort}`),
    );
});
