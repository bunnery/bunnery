/**
 * Bot signals: what a request's headers say about the client, added to the
 * decision's `risk`.
 *
 * ```bash
 * bun 10-challenges/bot-signals.ts
 * ```
 *
 * - `noUserAgent`, `libraryUserAgent` (curl, python-requests, …),
 *   `headlessUserAgent` and `clientHintsMismatch` read the `User-Agent` and
 *   `Sec-CH-UA` headers.
 * - `missingFetchMetadata` counts a browser's `User-Agent` without the
 *   `Sec-Fetch-Mode` every current browser sends: on a page request
 *   (`text/html` first in `Accept`), and on any request to a `browserPaths`
 *   route. A client that does not claim to be a browser is never counted
 *   by it, on a `browserPaths` route or anywhere else.
 * - None refuses alone: `challengeAt` challenges a request whose points
 *   reach it.
 */
import { createSecurity } from "@bunnery/security";
import { checkEqual, summary } from "../shared/check";
import { facts } from "../shared/facts";
import { show, step, title } from "../shared/console";

title("bot signals");

const CHROME =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const PAGE = "text/html,application/xhtml+xml,*/*;q=0.8";

const security = createSecurity({
  policy: { botSignals: { browserPaths: ["/app/**"] } },
  logger: () => {},
});

/** The signals the engine read from a request's headers, from its log line. */
const signalsOf = async (path: string, headers: Record<string, string>) => {
  const decision = await security.evaluate(
    facts("198.51.100.7", { path, headers }),
  );
  const hit = decision.hits.find((h) => h.rule === "botSignals");
  return { risk: decision.risk, reason: hit?.reason ?? "(none)" };
};

/* ------------------------------------------------------------------ */
step("a browser's page request: with Sec-Fetch-Mode, and without it");
const real = await signalsOf("/", {
  "user-agent": CHROME,
  accept: PAGE,
  "sec-fetch-mode": "navigate",
});
const scripted = await signalsOf("/", { "user-agent": CHROME, accept: PAGE });
show("a real browser", real);
show("a script claiming to be one", scripted);
checkEqual("a real browser shows nothing", real.risk, 0);
checkEqual(
  "the script's page request is counted",
  scripted.reason,
  "bot signals: missingFetchMetadata (risk 1)",
);

/* ------------------------------------------------------------------ */
step("a browser's JSON call: counted only on a browserPaths route");
const json = { "user-agent": CHROME, accept: "application/json" };
checkEqual("on /api/orders", (await signalsOf("/api/orders", json)).risk, 0);
checkEqual(
  "on /app/settings (browserPaths)",
  (await signalsOf("/app/settings", json)).reason,
  "bot signals: missingFetchMetadata (risk 1)",
);

/* ------------------------------------------------------------------ */
step("a client that does not claim to be a browser, on a browserPaths route");
const curl = await signalsOf("/app/settings", { "user-agent": "curl/8.5.0" });
const own = await signalsOf("/app/settings", { "user-agent": "acme-sync/2.1" });
show("curl", curl);
show("an app's own client", own);
checkEqual(
  "curl is counted as a library, not for fetch metadata",
  curl.reason,
  "bot signals: libraryUserAgent (risk 1)",
);
checkEqual("an unknown client shows nothing", own.risk, 0);

security.close();
summary();
