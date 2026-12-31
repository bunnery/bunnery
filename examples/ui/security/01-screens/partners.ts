/**
 * The security UI's Partners screens over a control plane with a partner
 * registry: each client's last call in the list and on its page, at a
 * phone's, a tablet's and a desktop's width; each credential's last use; and
 * the key and certificate dialogs, which check what is pasted before
 * anything is sent. Driven in headless Chrome; skips itself without one.
 * Each step is asserted.
 *
 * ```bash
 * bun 01-screens/partners.ts
 * ```
 *
 * - **Last call** is when a client last made a call that verified, read from
 *   the analytics (`partnerVerification({ record: analyticsPartnerHook(…) })`
 *   writes them; here the hook is called directly). A client the analytics
 *   did not see in 90 days says "Not seen in the last 90 days".
 * - **Fetching a token does not count**: it moves the client secret's own
 *   "Last used", not the client's last call (the negative control).
 * - **The key dialog** refuses a private key, as a PEM or as a JWK holding
 *   `d`, in the page: "That is a private key, and it was not sent.", and no
 *   request leaves. A public key PEM is registered.
 * - **The certificate dialog** checks the PEM before "Read the certificate"
 *   calls the API: text that is not a certificate, or a private key, is
 *   refused with no call; a certificate is read (its thumbprint, subject,
 *   issuer and dates). These steps need `openssl` and skip visibly without
 *   it.
 */
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import { testCa } from "@bunnery/common/mtls/testing";
import {
  analyticsPartnerHook,
  createAnalyticsRecorder,
} from "@bunnery/security/analytics";
import { createSecurityApi } from "@bunnery/security/control";
import { partnerRegistry } from "@bunnery/security/partners";
import { memoryStore } from "@bunnery/security/store";
import { jwkThumbprint } from "@bunnery/signatures";
import { securityUi, securityUiMountTags } from "@bunnery/ui/security";
import { until as untilIn } from "../../idle/helpers/browser";
import { chromeOrSkip, openView } from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("The Partners screens: last calls, and the key and certificate dialogs");

const chromePath = chromeOrSkip();
const withOpenssl = Bun.which("openssl") !== null;

const store = memoryStore();
await store.connect();
const registry = partnerRegistry({ store, logger: () => {} });
const api = createSecurityApi({
  store,
  partners: registry,
  basePath: "/security-api",
  authenticate: (req) => {
    const id = req.request.headers.get("x-op");
    return id === null ? null : { id, name: id };
  },
  owners: ["alice"],
  allowWithoutStepUp: true,
  signing: {
    keyId: "sk_example",
    privateKey: generateKeyPairSync("ed25519").privateKey,
  },
  audit: {
    signing: {
      keyId: "ak_example",
      privateKey: generateKeyPairSync("ed25519").privateKey,
    },
    allowNoExternalCheckpoints: true,
  },
  bans: { apiKeys: false, users: false },
  logger: () => {},
});
const ui = securityUi({ api, basePath: "/admin/security", logger: () => {} });
const tags = await securityUiMountTags(ui);

/** The page's own calls that send a key or a certificate, as `METHOD path`. */
const pageCalls: string[] = [];
const app = new BunHttpAdapter(0, { logger: () => {} });
app.use(api.basePath, (req, _res, next) => {
  const path = req.originalUrl.split("?")[0];
  if (
    req.method === "POST" &&
    (path.endsWith("/keys") ||
      path.endsWith("/certificates") ||
      path.endsWith("/certificates/thumbprint"))
  ) {
    pageCalls.push(`POST ${path}`);
  }
  next();
});
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
app.get("/host{/*rest}", (_req, res) =>
  res.type("html")
    .send(`<!doctype html><html lang="en"><head><title>Admin</title>${tags.html}</head>
<body><div id="console"></div><script type="module">
import { mountSecurityUi } from ${JSON.stringify(tags.module.href)};
mountSecurityUi(document.getElementById("console"), {
  apiBase: ${JSON.stringify(api.basePath)},
  basePath: "/host",
  headers: () => ({ "x-op": "alice" }),
});
</script></body></html>`),
);
await app.listen(0, "127.0.0.1");
const origin = `http://127.0.0.1:${app.server!.port}`;

/** alice's call to the control plane: the status and parsed body. */
async function control(method: string, route: string, body?: unknown) {
  const response = await app.fetch(`${api.basePath}${route}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-bun-security-csrf": "1",
      "x-op": "alice",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    status: response.status,
    body: (await response.json()) as {
      issued?: { keyId: string; secret: string }[];
    },
  };
}

/** An Ed25519 key pair: its public JWK and its private key. */
function ed25519Pair() {
  const pair = generateKeyPairSync("ed25519");
  const jwk = pair.publicKey.export({ format: "jwk" }) as {
    kty: string;
    crv: string;
    x: string;
  };
  return { jwk, pair };
}

const signing = ed25519Pair();
const signingKeyId = await jwkThumbprint(signing.jwk);

/** Makes client `id`, signing in with a client secret: the issued secret's key id. */
async function makeClient(
  id: string,
  requestSigning: Record<string, unknown>,
): Promise<string> {
  const made = await control("PUT", `/partners/clients/${id}`, {
    client: {
      partner: "Acme",
      active: true,
      clientAuth: { method: "client_secret" },
      requestSigning,
      tokenBinding: { mode: "none" },
      ipAllowlist: [],
    },
    revision: null,
    reason: "onboarding a partner",
  });
  return made.body.issued![0].keyId;
}

await makeClient("acme-orders", {
  alg: "ed25519",
  keys: [{ keyId: signingKeyId, jwk: signing.jwk }],
});
const quietSecret = await makeClient("acme-quiet", { alg: "off" });

const ca = withOpenssl ? testCa() : undefined;
const leaf = ca?.client("acme-mtls");
const renewed = ca?.client("acme-mtls-2027");
if (leaf !== undefined) {
  const tls = await control("PUT", "/partners/clients/acme-mtls", {
    client: {
      partner: "Acme",
      active: true,
      clientAuth: {
        method: "tls_client_auth",
        thumbprints: [{ thumbprint: leaf.thumbprint }],
      },
      requestSigning: { alg: "off" },
      tokenBinding: { mode: "certificate" },
      ipAllowlist: [],
    },
    revision: null,
    reason: "Acme over mTLS",
  });
  checkEqual("the certificate client is made", tls.status, 201);
}

// What the gateway's partnerVerification({ record }) writes: a call
// acme-orders signed ten minutes ago, and a token acme-quiet fetched two
// minutes ago, which is not a call.
const recorder = createAnalyticsRecorder({ service: "api" });
const record = analyticsPartnerHook({ recorder });
const minuteOf = (at: number) => at - (at % 60_000);
const calledAt = Date.now() - 10 * 60_000;
const tokenAt = Date.now() - 2 * 60_000;
const request = {
  type: "partner.request",
  address: "203.0.113.7",
  addressKey: "203.0.113.7",
  method: "POST",
} as const;
record({
  ...request,
  client: "acme-orders",
  at: calledAt,
  endpoint: "requests",
  keyId: signingKeyId,
  path: "/partner/orders",
});
record({
  ...request,
  client: "acme-quiet",
  at: tokenAt,
  endpoint: "token",
  keyId: quietSecret,
  path: "/oauth/token",
});
await store.addCounters!(recorder.flush({ all: true }));

const pageConsole: string[] = [];
const shutdown = async () => {
  await app.close();
  registry.close();
  ca?.cleanup();
};
const view = await openView(chromePath, pageConsole, shutdown);
const until = (expression: string) => untilIn(view, expression);
const root = `document.querySelector('[data-bun-ui="security"]')`;

/** Page-side: the list's rows, as `{ id, lastCall, dateTime, visible }`. */
const ROWS = `[...${root}.querySelectorAll('[data-testid="partner-row"]')].map((row) => {
  const cell = row.querySelector('[data-testid="partner-last-call"]');
  const box = cell.getBoundingClientRect();
  return {
    id: row.querySelector("a").textContent.trim(),
    lastCall: cell.textContent.trim(),
    dateTime: cell.querySelector("time")?.dateTime ?? null,
    visible: box.width > 0 && box.height > 0 && box.right <= innerWidth + 1,
  };
})`;

/** Row as the page reports it. */
interface Row {
  readonly id: string;
  readonly lastCall: string;
  readonly dateTime: string | null;
  readonly visible: boolean;
}

/** Types `value` into the dialog's `testId` field, as React hears a person type or choose. */
const setField = (testId: string, value: string) =>
  view.evaluate(`(() => {
    const field = document.querySelector('[data-testid="${testId}"]');
    const proto = field instanceof HTMLSelectElement ? HTMLSelectElement.prototype
      : field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  })()`);
const click = (testId: string) =>
  view.evaluate(`document.querySelector('[data-testid="${testId}"]').click()`);
/** Whether the page says `words`, within 15 s. */
const says = (words: string) =>
  until(`document.body.textContent.includes(${JSON.stringify(words)})`);

const PRIVATE_MESSAGE = "That is a private key, and it was not sent.";

try {
  /* ---------------------------------------------------------------- */
  step("The list: each client's last call, at three widths");

  for (const [width, height] of [
    [1280, 900],
    [768, 1024],
    [390, 844],
  ] as const) {
    await view.resize(width, height);
    await view.navigate(`${origin}/host/partners`);
    check(
      `${width} px: the clients are listed`,
      await until(
        `${root}?.querySelectorAll('[data-testid="partner-row"]').length >= 2`,
      ),
      await view.evaluate(`${root}?.textContent.slice(0, 300)`),
    );
    const rows = await view.evaluate<Row[]>(ROWS);
    const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
    if (width === 1280) show("the rows", rows);
    checkEqual(
      `${width} px: acme-orders's last call is the minute it called`,
      byId["acme-orders"]?.dateTime,
      new Date(minuteOf(calledAt)).toISOString(),
    );
    checkEqual(
      `${width} px: acme-quiet only fetched a token, so is not seen`,
      byId["acme-quiet"]?.lastCall,
      "Not seen in the last 90 days",
    );
    check(
      `${width} px: the last call is on screen for every client`,
      rows.every((row) => row.visible),
      rows,
    );
    check(
      `${width} px: no sideways scroll`,
      await view.evaluate<boolean>(
        `document.documentElement.scrollWidth <= innerWidth`,
      ),
    );
  }
  await view.resize(1280, 900);

  /* ---------------------------------------------------------------- */
  step("A client's page: its last call, and each credential's last use");

  await view.navigate(`${origin}/host/partners/clients/acme-quiet`);
  check(
    "acme-quiet's page",
    await until(
      `${root}?.querySelector('[data-testid="partner-detail-last-call"]')`,
    ),
  );
  checkEqual(
    "its last call: not seen",
    await view.evaluate(
      `${root}.querySelector('[data-testid="partner-detail-last-call"]').textContent.trim()`,
    ),
    "Not seen in the last 90 days",
  );
  checkEqual(
    "while its client secret was last used for the token",
    await view.evaluate(
      `${root}.querySelector('[data-testid="partner-credential-last-used"] time')?.dateTime ?? null`,
    ),
    new Date(minuteOf(tokenAt)).toISOString(),
  );

  await view.navigate(`${origin}/host/partners/clients/acme-orders`);
  check(
    "acme-orders's page",
    await until(
      `${root}?.querySelector('[data-testid="partner-detail-last-call"] time')`,
    ),
  );
  checkEqual(
    "its last call: the minute it called",
    await view.evaluate(
      `${root}.querySelector('[data-testid="partner-detail-last-call"] time').dateTime`,
    ),
    new Date(minuteOf(calledAt)).toISOString(),
  );
  const lastUses = await view.evaluate<string[]>(
    `[...${root}.querySelectorAll('[data-testid="partner-credential"]')].map((row) => row.querySelector("code").textContent.trim() + ": " + row.querySelector('[data-testid="partner-credential-last-used"]').textContent.trim())`,
  );
  show("its credentials", lastUses);
  check(
    "its client secret, which fetched no token: not used",
    lastUses.some((line) => line.endsWith(": Not used in the last 90 days")),
    lastUses,
  );
  check(
    "its signing key: used for the call",
    lastUses.some(
      (line) =>
        line.startsWith(`${signingKeyId}: `) &&
        !line.endsWith("Not used in the last 90 days"),
    ),
    lastUses,
  );

  /* ---------------------------------------------------------------- */
  step("The key dialog: a private key is refused in the page, never sent");

  await click("partner-register-signing");
  check(
    "the dialog asks for the public key",
    await until(`document.querySelector('[data-testid="partner-pem"]')`),
  );
  const fresh = ed25519Pair();
  await setField(
    "partner-pem",
    fresh.pair.privateKey.export({ format: "pem", type: "pkcs8" }) as string,
  );
  await setField("partner-overlap", "7");
  await setField("partner-reason", "Acme's new signing key");
  pageCalls.length = 0;
  await click("partner-dialog-submit");
  check("a private key PEM: said so", await says(PRIVATE_MESSAGE));
  checkEqual("and nothing was sent", pageCalls, []);

  const privateJwk = fresh.pair.privateKey.export({ format: "jwk" });
  await setField("partner-pem", JSON.stringify(privateJwk));
  await click("partner-dialog-submit");
  check(
    "a JWK holding d: said so",
    await says(PRIVATE_MESSAGE),
    await view.evaluate(`document.body.textContent.slice(-400)`),
  );
  checkEqual("and nothing was sent", pageCalls, []);

  await setField(
    "partner-pem",
    fresh.pair.publicKey.export({ format: "pem", type: "spki" }) as string,
  );
  await click("partner-dialog-submit");
  const freshKeyId = await jwkThumbprint(fresh.jwk);
  check(
    "a public key PEM is registered: listed under its thumbprint",
    await until(
      `[...${root}.querySelectorAll('[data-testid="partner-credential"] code')].some((el) => el.textContent.trim() === ${JSON.stringify(freshKeyId)})`,
    ),
    pageConsole.slice(-5),
  );
  checkEqual("one call sent it", pageCalls, [
    "POST /security-api/partners/clients/acme-orders/keys",
  ]);

  /* ---------------------------------------------------------------- */
  step("The certificate dialog: the PEM is checked before it is read");

  if (leaf === undefined || renewed === undefined) {
    console.log(
      "skipped: the certificate steps need the openssl command on PATH",
    );
  } else {
    await view.navigate(`${origin}/host/partners/clients/acme-mtls`);
    check(
      "acme-mtls's page offers Register a certificate",
      await until(
        `document.querySelector('[data-testid="partner-register-certificate"]')`,
      ),
    );
    await click("partner-register-certificate");
    check(
      "the dialog asks for the certificate",
      await until(`document.querySelector('[data-testid="partner-pem"]')`),
    );
    pageCalls.length = 0;
    await setField("partner-pem", "not a certificate");
    await click("partner-preview");
    check(
      "text that is not a certificate: said so",
      await says("A certificate, as a CERTIFICATE PEM."),
    );
    await setField("partner-pem", leaf.key);
    await click("partner-preview");
    check("its private key: said so", await says(PRIVATE_MESSAGE));
    checkEqual("and nothing was sent", pageCalls, []);

    await setField("partner-pem", renewed.cert);
    await click("partner-preview");
    check(
      "a certificate is read",
      await until(
        `document.querySelector('[data-testid="partner-certificate"]')`,
      ),
    );
    const read = await view.evaluate<string>(
      `document.querySelector('[data-testid="partner-certificate"]').textContent`,
    );
    show("what it read", read);
    check("its thumbprint", read.includes(renewed.thumbprint), read);
    check("its subject", read.includes("acme-mtls-2027"), read);
    checkEqual("one call read it", pageCalls, [
      "POST /security-api/partners/certificates/thumbprint",
    ]);
  }
} finally {
  view.close();
  await shutdown();
}

summary();
