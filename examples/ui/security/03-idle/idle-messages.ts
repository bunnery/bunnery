/**
 * The idle timeout's wording as messages: `kit.idle.<key>` in the security
 * UI's `messages`, per language, in place of the deprecated `idleText`.
 *
 * ```bash
 * bun 03-idle/idle-messages.ts
 * ```
 *
 * - **`messages`** takes the warning's, the lock screen's, the tab's and the
 *   signed-out wording per language (`kit.idle.warningTitle`,
 *   `kit.idle.lockTitle`, `kit.idle.coveredTitle`, `kit.idle.signedOut`),
 *   with the arguments each message's English takes (`{app}` in the two
 *   titles of the lock, `{duration}` in the signed-out sentence); the page
 *   carries the reader's language's.
 * - **`idleText` still works** until 5.0, and the UI warns once, on its
 *   logger, naming the `kit.idle.` keys to move each sentence to.
 * - **A sentence set in both** is refused when the UI is made, a
 *   `ConfigError` naming the key: keep one.
 */
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter, createTestLogger } from "@bunnery/common";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import {
  SECURITY_UI_CONFIG_ELEMENT_ID,
  securityUi,
} from "@bunnery/ui/security";
import type { SecurityUiConfig } from "@bunnery/ui/security";
import type {
  SecurityUiMessageKey,
  UiMessages,
} from "@bunnery/ui/security/browser";
import {
  check,
  checkEqual,
  checkRejects,
  summary,
} from "../../jobs/shared/check";
import { step, title } from "../../jobs/shared/console";

title("the idle timeout's wording as messages (kit.idle.*)");

const api = createSecurityApi({
  store: memoryStore(),
  basePath: "/admin/security-api",
  authenticate: () => ({ id: "alice", name: "alice", sessionId: "s-alice" }),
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

/** The idle timeout's sentences in English and French. */
const messages: UiMessages<SecurityUiMessageKey> = {
  en: {
    "kit.idle.warningTitle": "Still with us?",
    "kit.idle.signedOut": "You were away {duration}, so we signed you out.",
  },
  fr: {
    "kit.idle.warningTitle": "Toujours là ?",
    "kit.idle.lockTitle": "{app} est verrouillé",
    "kit.idle.signedOut": "Vous étiez absent {duration} : session fermée.",
  },
};

/** The page `ui` serves for `language`, and its configuration. */
async function pageOf(ui: ReturnType<typeof securityUi>, language: string) {
  const app = new BunHttpAdapter(0, { logger: () => {} });
  app.use(api.basePath, api.router);
  app.use(ui.basePath, ui.router);
  const response = await app.fetch(`${ui.basePath}/sessions`, {
    headers: { "accept-language": language },
  });
  const raw = new RegExp(
    `<script type="application/json" id="${SECURITY_UI_CONFIG_ELEMENT_ID}"[^>]*>([\\s\\S]*?)</script>`,
  ).exec(await response.text())?.[1];
  return JSON.parse(raw ?? "null") as SecurityUiConfig;
}

/* ------------------------------------------------------------------ */
step("messages: the idle timeout's sentences per language");

const quiet = createTestLogger();
const ui = securityUi({
  api,
  basePath: "/admin/security",
  messages,
  logger: quiet.logger,
});
const fr = await pageOf(ui, "fr-FR");
checkEqual("a French reader gets French", fr.i18n?.locale, "fr");
checkEqual(
  "the warning's title",
  fr.i18n?.messages.fr?.["kit.idle.warningTitle"],
  "Toujours là ?",
);
checkEqual(
  "the lock screen's, with {app}",
  fr.i18n?.messages.fr?.["kit.idle.lockTitle"],
  "{app} est verrouillé",
);
const en = await pageOf(ui, "en-GB");
checkEqual(
  "an English reader gets your English",
  en.i18n?.messages.en?.["kit.idle.signedOut"],
  "You were away {duration}, so we signed you out.",
);
checkEqual(
  "no deprecation warning without idleText",
  quiet.events.filter((event) => event.level === "warn").map((e) => e.message),
  [],
);

/* ------------------------------------------------------------------ */
step("idleText still works, and warns once naming the keys");

const legacy = createTestLogger();
const old = securityUi({
  api,
  basePath: "/admin/security",
  idleText: { warningTitle: "Still with us?", lockTitle: "{app} is locked" },
  logger: legacy.logger,
});
const warnings = legacy.events.filter((event) => event.level === "warn");
checkEqual("one warning", warnings.length, 1);
checkEqual(
  "naming where each sentence goes",
  warnings[0]?.message,
  'idleText is deprecated and will be removed in 5.0: give the same sentences in messages, per language, under "kit.idle.warningTitle", "kit.idle.lockTitle"',
);
checkEqual(
  "the page still carries it",
  (await pageOf(old, "en")).idleText?.warningTitle,
  "Still with us?",
);

/* ------------------------------------------------------------------ */
step("A sentence set in both is refused");

await checkRejects(
  "idleText.warningTitle and messages' kit.idle.warningTitle",
  () =>
    securityUi({
      api,
      basePath: "/admin/security",
      idleText: { warningTitle: "Still there?" },
      messages,
      logger: () => {},
    }),
  { name: "ConfigError", message: /kit\.idle\.warningTitle"\] are both set/ },
);
check(
  "a different sentence in each is fine",
  securityUi({
    api,
    basePath: "/admin/security",
    idleText: { coveredTitle: "{app} is paused" },
    messages,
    logger: () => {},
  }).basePath === "/admin/security",
);
await checkRejects(
  "an argument the English lacks, in kit.idle.warningTitle",
  () =>
    securityUi({
      api,
      basePath: "/admin/security",
      messages: { fr: { "kit.idle.warningTitle": "Toujours là, {name} ?" } },
      logger: () => {},
    }),
  { name: "ConfigError", message: /kit\.idle\.warningTitle/ },
);

summary();
