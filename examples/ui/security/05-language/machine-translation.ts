/**
 * `machineTranslation`: when the security UI asks your app's translator for the
 * text a language lacks, checked with a translator that counts what it is
 * sent, and no socket (`app.fetch()`).
 *
 * ```bash
 * bun 05-language/machine-translation.ts
 * ```
 *
 * - **`"on-demand"`, the default.** Serving a page asks nothing: the page
 *   comes in English where German is missing, and its configuration says
 *   the server translates on request (`config.i18n.onDemand`). The page
 *   then posts the keys its screen showed without German to
 *   `<basePath>/i18n/de/wanted`, and gets their translations back. A key
 *   asked again, by this reader or another, is never sent to the
 *   translator twice, and the next page load carries what arrived.
 * - **The route is checked**: the UI's CSRF header, JSON, the UI's own
 *   keys only (an unknown key is a 400), at most 500 at a time, a language
 *   the UI offers (404 otherwise).
 * - **`"ahead"`** sends the whole UI's English for each language once,
 *   after the first page in it: what that costs is printed below.
 * - **`"off"`** never asks; the route answers 404.
 * - Without an `i18n` that has a translator, `machineTranslation` is a
 *   `ConfigError`.
 */
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { createI18n } from "@bunnery/i18n";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { securityUi } from "@bunnery/ui/security";
import {
  check,
  checkEqual,
  checkRejects,
  summary,
} from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";
import { countingTranslator, settled } from "../../jobs/shared/translator";

title("machineTranslation: on-demand, ahead and off");

const api = createSecurityApi({
  basePath: "/security-api",
  store: memoryStore(),
  authenticate: () => ({ id: "alice", name: "Alice" }),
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
  bans: { secret: "fleet-keying-secret-for-the-example-0123456789" },
  logger: () => {},
});

/** The page's configuration, from the JSON element of its shell. */
function parseShell(html: string) {
  const json =
    /<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/.exec(html)![1];
  return {
    config: JSON.parse(json) as {
      i18n?: {
        locale: string;
        messages: Record<string, Record<string, string>>;
        onDemand?: { csrfHeader: string | null } | null;
      };
    },
  };
}

/** Keys two screens show: the pager and the error view. */
const SCREEN_KEYS = ["kit.pager.label", "kit.error.retry", "kit.error.title"];

/** A security UI at `basePath` over an i18n in English and German whose translator counts. */
function translatedUi(
  basePath: string,
  machineTranslation?: "on-demand" | "ahead" | "off",
) {
  const counting = countingTranslator();
  const i18n = createI18n({
    locales: ["en", "de"],
    translate: counting.translator,
  });
  const ui = securityUi({
    api,
    basePath,
    i18n,
    machineTranslation,
    logger: noopLogger,
  });
  return { counting, i18n, ui };
}

const app = new BunHttpAdapter(0, { logger: noopLogger });
app.use(api.basePath, api.router);
const onDemand = translatedUi("/security");
const ahead = translatedUi("/security-ahead", "ahead");
const off = translatedUi("/security-off", "off");
for (const { ui } of [onDemand, ahead, off]) app.use(ui.basePath, ui.router);

/** The page at `path`, in German. */
async function germanPage(path: string) {
  const response = await app.fetch(path, {
    headers: { "accept-language": "de" },
  });
  return parseShell(await response.text());
}

/** Posts `keys` to `<basePath>/i18n/<locale>/wanted` as the page does. */
function wanted(
  basePath: string,
  keys: unknown,
  {
    locale = "de",
    headers = { "x-bun-security-csrf": "1" },
  }: { locale?: string; headers?: Record<string, string> } = {},
) {
  return app.fetch(`${basePath}/i18n/${locale}/wanted`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ keys }),
  });
}

/* ------------------------------------------------------------------ */
step('"on-demand": the page, then what its screen lacks');

const first = await germanPage("/security/");
checkEqual(
  "the page in German, its server translating on request",
  [first.config.i18n?.locale, first.config.i18n?.onDemand],
  ["de", { csrfHeader: "x-bun-security-csrf" }],
);
checkEqual(
  "serving it asked the translator nothing",
  onDemand.counting.calls,
  0,
);

const answer = await wanted("/security", SCREEN_KEYS);
const body = (await answer.json()) as { messages: Record<string, string> };
show("POST /security/i18n/de/wanted", body);
checkEqual(
  "200, every key's translation",
  [answer.status, Object.keys(body.messages).sort()],
  [200, [...SCREEN_KEYS].sort()],
);
checkEqual(
  "the translator was sent those keys alone",
  [...onDemand.counting.keys].sort(),
  [...SCREEN_KEYS].sort(),
);

const [again, other] = await Promise.all([
  wanted("/security", SCREEN_KEYS),
  wanted("/security", SCREEN_KEYS.slice(0, 1)),
]);
checkEqual(
  "asked again, by two readers at once: answered, nothing sent again",
  [again.status, other.status, onDemand.counting.messages],
  [200, 200, SCREEN_KEYS.length],
);
const next = await germanPage("/security/");
check(
  "the next page load carries what arrived",
  SCREEN_KEYS.every((key) =>
    next.config.i18n?.messages.de?.[key]?.startsWith("[de] "),
  ),
  next.config.i18n?.messages.de,
);

/* ------------------------------------------------------------------ */
step("the route refuses");

const refusals = [
  ["no CSRF header", wanted("/security", SCREEN_KEYS, { headers: {} })],
  ["a key the UI does not have", wanted("/security", ["shop.cart.title"])],
  [
    "more than 500 keys",
    wanted(
      "/security",
      Array.from({ length: 501 }, () => SCREEN_KEYS[0]),
    ),
  ],
  [
    "a language not offered",
    wanted("/security", SCREEN_KEYS, { locale: "fr" }),
  ],
] as const;
for (const [label, request] of refusals) {
  const response = await request;
  const problem = (await response.json()) as { detail: string };
  show(label, `${response.status} ${problem.detail}`);
}
checkEqual(
  "403, 400, 400, 404",
  await Promise.all(
    refusals.map(async ([, request]) => (await request).status),
  ),
  [403, 400, 400, 404],
);

/* ------------------------------------------------------------------ */
step('"ahead": the whole UI, after the first page in a language');

const aheadPage = await germanPage("/security-ahead/");
checkEqual(
  "the page does not ask itself",
  aheadPage.config.i18n?.onDemand,
  null,
);
await settled(() => ahead.counting.messages);
show(
  "what one language cost",
  `${ahead.counting.messages} messages, ${ahead.counting.characters} characters of English, in ${ahead.counting.calls} requests`,
);
check(
  "the whole UI was sent: over a thousand messages",
  ahead.counting.messages > 1000,
  ahead.counting.messages,
);
const aheadNext = await germanPage("/security-ahead/");
check(
  "the next page load is in German throughout",
  Object.keys(aheadNext.config.i18n?.messages.de ?? {}).length >=
    ahead.counting.messages,
);

/* ------------------------------------------------------------------ */
step('"off": never');

await germanPage("/security-off/");
const offAnswer = await wanted("/security-off", SCREEN_KEYS);
checkEqual(
  "the page and the route asked nothing; the route is 404",
  [off.counting.calls, offAnswer.status],
  [0, 404],
);

/* ------------------------------------------------------------------ */
step("without a translator");

await checkRejects(
  "machineTranslation without i18n",
  () =>
    securityUi({
      api,
      basePath: "/security-x",
      machineTranslation: "on-demand",
    }),
  {
    name: "ConfigError",
    message: /^machineTranslation needs i18n with a translator$/,
  },
);

summary();

for (const { i18n } of [onDemand, ahead, off]) i18n.close();
api.live.close();
api.close();
