/**
 * Partner calls on NestJS, the rest of it: `SecurityModule.forRootAsync()`
 * with a factory returning `partners`, `@PartnerRoute()` on a controller
 * with a handler's own winning, and the two mistakes that answer an error
 * rather than let a call through (`modules/`, one role per file).
 *
 * ```bash
 * bun 23-partners/nest-partners-async.ts
 * ```
 *
 * - **`forRootAsync({ imports, inject, useFactory })`**: the factory gets
 *   your providers and returns `partners` beside the rest of the options.
 * - **`@PartnerRoute()` on a controller** applies to each of its handlers;
 *   a handler's own replaces it, not adds to it.
 * - **`@Partner()` on a route `PartnerGuard` does not guard** throws: the
 *   call gets an error answer, and the handler never runs with no partner.
 * - **`PartnerGuard` with no `partners`** in the module throws on the call
 *   too: a misconfigured app refuses partner calls rather than admit them.
 */
import type { INestApplication } from "@nestjs/common";
import { BunHttpAdapter } from "@bunnery/nest";
import { signRequest } from "@bunnery/signatures";
import { NestFactory } from "@nestjs/core";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { AsyncAppModule } from "./modules/async-app.module";
import { NoPartnersModule } from "./modules/no-partners.module";
import { ISSUED, ORIGIN, SIGNING } from "./modules/partners.service";
import "reflect-metadata";

title(
  "partner calls on NestJS: forRootAsync(), controller-wide @PartnerRoute()",
);

/** A Nest application of `module` on a fresh adapter, and the adapter. */
async function start(module: typeof AsyncAppModule | typeof NoPartnersModule) {
  const adapter = new BunHttpAdapter();
  const app: INestApplication = await NestFactory.create(module, adapter, {
    logger: false,
    rawBody: true,
  });
  await app.init();
  return { app, adapter };
}

/** A call to `path` on `adapter`, signed by acme-orders unless `sign` is false. */
async function call(
  adapter: BunHttpAdapter,
  path: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    sign?: false | { components?: string[] };
  } = {},
) {
  let request = new Request(ORIGIN + path, {
    method: init.method ?? "GET",
    headers: init.headers,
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
    remoteAddress: "203.0.113.9",
  });
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

const first = await start(AsyncAppModule);
try {
  /* ---------------------------------------------------------------- */
  step("forRootAsync(): partners from the factory");
  const token = await first.adapter.fetch("/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: "acme-orders",
      client_secret: ISSUED.secret,
    }).toString(),
    remoteAddress: "203.0.113.9",
  });
  const minted = (await token.json()) as { access_token?: string };
  checkEqual(
    "the token endpoint got the factory's partners through @InjectPartners()",
    [token.status, typeof minted.access_token],
    [200, "string"],
  );
  const bearer = { authorization: `Bearer ${String(minted.access_token)}` };

  /* ---------------------------------------------------------------- */
  step("@PartnerRoute() on the controller: idempotency-key on each handler");
  const post = {
    method: "POST",
    headers: { ...bearer, "idempotency-key": "t-1" },
  };
  const short = await call(first.adapter, "/partner/transfers", post);
  show("POST signed without idempotency-key", short.body);
  checkEqual(
    "refused: the controller's components apply",
    [short.status, short.body.code],
    [401, "signature-components"],
  );
  const covered = await call(first.adapter, "/partner/transfers", {
    ...post,
    headers: { ...bearer, "idempotency-key": "t-2" },
    sign: { components: ["idempotency-key"] },
  });
  checkEqual(
    "signed with it: verified",
    [covered.status, covered.body.client],
    [201, "acme-orders"],
  );

  /* ---------------------------------------------------------------- */
  step("the handler's own @PartnerRoute() wins: @query, not idempotency-key");
  const search = "/partner/transfers/search?status=open";
  const noQuery = await call(first.adapter, search, { headers: bearer });
  checkEqual(
    "signed without @query: refused",
    [noQuery.status, noQuery.body.code],
    [401, "signature-components"],
  );
  const withQuery = await call(first.adapter, search, {
    headers: bearer,
    sign: { components: ["@query"] },
  });
  checkEqual(
    "signed with @query and no idempotency-key: verified, the controller's replaced",
    [withQuery.status, withQuery.body.client],
    [200, "acme-orders"],
  );

  /* ---------------------------------------------------------------- */
  step("@Partner() on a route PartnerGuard does not guard");
  const open = await call(first.adapter, "/open/whoami", { headers: bearer });
  show("GET /open/whoami", open);
  checkEqual(
    "a signed call still gets an error answer: the handler never runs",
    [open.status, open.body.client],
    [500, undefined],
  );
} finally {
  await first.app.close();
}

/* ------------------------------------------------------------------ */
step("PartnerGuard with no partners in the module");
const bare = await start(NoPartnersModule);
try {
  const refused = await call(bare.adapter, "/partner/orders");
  show("GET /partner/orders", refused);
  checkEqual(
    "an error answer, not a call let through",
    [refused.status, refused.body.client],
    [500, undefined],
  );
} finally {
  await bare.app.close();
}

summary();
