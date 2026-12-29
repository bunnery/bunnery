import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { signRequest } from "@bunnery/signatures";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { ORIGIN, SIGNING, TOKEN } from "./partners.service";

const adapter = new BunHttpAdapter();
// rawBody: a signed body is checked over its exact bytes.
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
  rawBody: true,
});
await app.init();

// What the partner's program sends: its token, and the request signed.
const request = new Request(`${ORIGIN}/partner/orders`, {
  headers: { authorization: `Bearer ${TOKEN}` },
});
const signed = await signRequest(request, {
  alg: "ed25519",
  key: SIGNING.privateKey,
  keyId: "k1",
});

const good = await adapter.fetch("/partner/orders", {
  headers: signed.headers,
});
console.log(good.status, await good.text());

// The same token copied by someone who cannot sign.
const copied = await adapter.fetch("/partner/orders", {
  headers: request.headers,
});
const { code } = (await copied.json()) as { code: string };
console.log(copied.status, code);

await app.close();
