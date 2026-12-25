import "reflect-metadata";
import { forwardedClientCertificate } from "@bunnery/common/mtls";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});

// Believe the certificate header only from the proxy on this computer.
app.use(
  forwardedClientCertificate({
    from: { header: "x-client-cert-sha256", thumbprint: true },
    proxies: "loopback",
  }),
);
await app.init();

const partner = "CC60__qPq8xqEm_2DIxw7bpyjcgphI3r7K3_DlM8pds";

// The proxy checked the partner's certificate and forwards its thumbprint.
const fromProxy = await adapter.fetch("/orders", {
  method: "POST",
  remoteAddress: "127.0.0.1",
  headers: { "x-client-cert-sha256": partner },
});
console.log(fromProxy.status, await fromProxy.text());

// Someone who skips the proxy and writes the header themselves.
const forged = await adapter.fetch("/orders", {
  method: "POST",
  remoteAddress: "198.51.100.9",
  headers: { "x-client-cert-sha256": partner },
});
const { code } = (await forged.json()) as { code: string };
console.log(forged.status, code);

await app.close();
