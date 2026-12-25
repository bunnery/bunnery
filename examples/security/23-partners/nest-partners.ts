/**
 * Partner calls on a NestJS application: `SecurityModule.forRoot({
 * partners })`, `PartnerGuard`, `@Partner()`, `@PartnerRoute()` and a
 * token endpoint through `@InjectPartners()` (`modules/`, one role per
 * file).
 *
 * ```bash
 * bun 23-partners/nest-partners.ts
 * ```
 *
 * - The app is created with `rawBody: true`: a signed call's
 *   `Content-Digest` is checked over the body's exact bytes, which Nest
 *   keeps only then. Without it the module refuses to start.
 * - A refusal is @bunnery/security's own problem+json, with the `code` the
 *   partner acts on; an exception filter cannot change it, and the handler
 *   never runs.
 * - `@PartnerRoute({ components: ["idempotency-key"] })` requires that
 *   header in the signature on `POST /partner/payments`.
 */
import { BunHttpAdapter } from "@bunnery/nest";
import { signRequest } from "@bunnery/signatures";
import { NestFactory } from "@nestjs/core";
import { checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { AppModule } from "./modules/app.module";
import { ISSUED, ORIGIN, SIGNING } from "./modules/partners.service";
import "reflect-metadata";

title("partner calls on NestJS: PartnerGuard, @Partner(), @PartnerRoute()");

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: false,
  rawBody: true,
});
await app.init();

/** A call to `path`, signed by acme-orders unless `sign` is false. */
async function call(
  path: string,
  init: {
    method?: string;
    body?: string;
    headers?: Record<string, string>;
    sign?: false | { components?: string[] };
  } = {},
) {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("content-type"))
    headers.set("content-type", "application/json");
  let request = new Request(ORIGIN + path, {
    method: init.method ?? "GET",
    headers,
    body: init.body,
  });
  if (init.sign !== false)
    request = await signRequest(request, {
      alg: "ed25519",
      key: SIGNING.privateKey,
      keyId: "k1",
      ...init.sign,
    });
  const response = await adapter.fetch(path, {
    method: request.method,
    headers: request.headers,
    body: init.body,
    remoteAddress: "203.0.113.9",
  });
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

/* ------------------------------------------------------------------ */
step("a token from the app's token endpoint");
const issued = await call("/oauth/token", {
  method: "POST",
  sign: false,
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    grant_type: "client_credentials",
    client_id: "acme-orders",
    client_secret: ISSUED.secret,
  }).toString(),
});
checkEqual("issued", [issued.status, issued.body.token_type], [200, "Bearer"]);
const bearer = { authorization: `Bearer ${String(issued.body.access_token)}` };

/* ------------------------------------------------------------------ */
step("PartnerGuard: a signed call, then an unsigned one");
const listed = await call("/partner/orders", { headers: bearer });
show("GET /partner/orders", listed.body);
checkEqual("verified, read with @Partner()", listed.body, {
  client: "acme-orders",
  keyId: "k1",
});
const unsigned = await call("/partner/orders", {
  headers: bearer,
  sign: false,
});
show("unsigned", unsigned.body);
checkEqual(
  "refused with the partner problem",
  [unsigned.status, unsigned.body.code],
  [401, "signature-missing"],
);

/* ------------------------------------------------------------------ */
step("@PartnerRoute(): payments need idempotency-key signed");
const pay = {
  method: "POST",
  body: '{"amount":12}',
  headers: { ...bearer, "idempotency-key": "pay-1" },
};
const short = await call("/partner/payments", pay);
checkEqual(
  "signed without it: refused",
  short.body.code,
  "signature-components",
);
const covered = await call("/partner/payments", {
  ...pay,
  headers: { ...pay.headers, "idempotency-key": "pay-2" },
  sign: { components: ["idempotency-key"] },
});
checkEqual(
  "signed with it, the body checked over its bytes",
  [covered.status, covered.body.body],
  [201, { amount: 12 }],
);
await app.close();

/* ------------------------------------------------------------------ */
step("without rawBody: true, the module refuses to start");
await checkRejects(
  "a ConfigError at bootstrap",
  async () => {
    const other = await NestFactory.create(AppModule, new BunHttpAdapter(), {
      logger: false,
      abortOnError: false,
    });
    try {
      await other.init();
    } finally {
      await other.close();
    }
  },
  {
    name: "ConfigError",
    message: /partners needs the application created with rawBody: true/,
  },
);

summary();
