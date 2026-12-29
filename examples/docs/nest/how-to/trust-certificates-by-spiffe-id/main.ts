import "reflect-metadata";
import { forwardedClientCertificate } from "@bunnery/common/mtls";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
// The proxy in front checks each client's certificate, and forwards it in the
// standard Client-Cert header. Believe it only from the proxy, and check that
// the partners' CA issued it.
app.use(
  forwardedClientCertificate({
    from: "rfc9440",
    proxies: "loopback",
    verify: { ca: await Bun.file("certs/partners-ca.pem").text() },
  }),
);
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
