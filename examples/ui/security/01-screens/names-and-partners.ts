/**
 * Who acted, by name: `createSecurityApi({ operatorNames })` and what the
 * security UI shows with it and without it; and the Partners section of a
 * control plane that has no partner registry. Driven in headless Chrome;
 * skips itself without one. Each step is asserted.
 *
 * ```bash
 * bun 01-screens/names-and-partners.ts
 * ```
 *
 * - **`operatorNames`** looks ids up in your directory. `POST
 *   /operators/lookup` answers one `{ id, name }` per id asked, `name`
 *   `null` for one the directory does not know, and `GET /meta` says
 *   `operatorNames: true`.
 * - **The screens name people**: the audit list shows "Bob Ortiz" where the
 *   entry's actor is `bob`, with the id on hover. Every id on a screen goes
 *   in one lookup, and the control plane keeps each name (five minutes by
 *   default), so a name it was asked for a moment ago costs your directory
 *   nothing.
 * - **Without it**, `GET /meta` says `operatorNames: false` and the screens
 *   show the ids.
 * - **Partners without `partners`**: the section says the control plane
 *   serves no partners, and offers no New client.
 */
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { securityUi, securityUiMountTags } from "@bunnery/ui/security";
import { chromeOrSkip, openView } from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("Operators by name, and Partners without a registry");

const chromePath = chromeOrSkip();

/** The directory the host keeps: ids to display names. */
const directory: Record<string, string> = {
  alice: "Alice Ng",
  bob: "Bob Ortiz",
};
/** Each lookup the control plane made, the ids it asked for. */
const lookups: string[][] = [];

/** A control plane at `basePath`, with `operatorNames` or without. */
function controlPlane(basePath: string, named: boolean) {
  return createSecurityApi({
    store: memoryStore(),
    basePath,
    authenticate: (req) => {
      const id = req.request.headers.get("x-op");
      return id === null ? null : { id, name: id };
    },
    owners: ["alice", "bob"],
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
    ...(named
      ? {
          operatorNames: (ids: readonly string[]) => {
            lookups.push([...ids]);
            return Object.fromEntries(
              ids.flatMap((id) =>
                directory[id] === undefined ? [] : [[id, directory[id]]],
              ),
            );
          },
        }
      : {}),
  });
}

const named = controlPlane("/named-api", true);
const plain = controlPlane("/plain-api", false);
const ui = securityUi({
  api: named,
  basePath: "/admin/security",
  logger: () => {},
});
const tags = await securityUiMountTags(ui);

/** The page's calls to POST /operators/lookup, each one's ids. */
const pageLookups: string[][] = [];
const app = new BunHttpAdapter();
app.post(`${named.basePath}/operators/lookup`, (req, _res, next) => {
  if (req.get("referer") !== null)
    pageLookups.push((req.body as { ids: string[] }).ids);
  next();
});
app.use(named.basePath, named.router);
app.use(plain.basePath, plain.router);
app.use(ui.basePath, ui.router);

/** The host's page at `path`, mounting the console over `apiBase` as alice. */
const page = (
  path: string,
  apiBase: string,
) => `<!doctype html><html lang="en"><head>${tags.html}</head>
<body><div id="console"></div><script type="module">
import { mountSecurityUi } from ${JSON.stringify(tags.module.href)};
mountSecurityUi(document.getElementById("console"), {
  apiBase: ${JSON.stringify(apiBase)},
  basePath: ${JSON.stringify(path)},
  headers: () => ({ "x-op": "alice" }),
});
</script></body></html>`;
app.get("/host/named{/*rest}", (_req, res) =>
  res.type("html").send(page("/host/named", named.basePath)),
);
app.get("/host/plain{/*rest}", (_req, res) =>
  res.type("html").send(page("/host/plain", plain.basePath)),
);
await app.listen(0);
const origin = `http://127.0.0.1:${app.server!.port}`;

/** Calls `api` as `operator`. */
const call = (
  api: { basePath: string },
  operator: string,
  path: string,
  init: RequestInit = {},
) =>
  app.fetch(`${api.basePath}${path}`, {
    ...init,
    headers: {
      "x-op": operator,
      "content-type": "application/json",
      // The header every write must carry, which a cross-site form cannot.
      "x-bun-security-csrf": "1",
      ...(init.headers as Record<string, string> | undefined),
    },
  });

/* ------------------------------------------------------------------ */
step("The API: POST /operators/lookup, and /meta");

const answer = (await (
  await call(named, "alice", "/operators/lookup", {
    method: "POST",
    body: JSON.stringify({ ids: ["bob", "carol", "bob"] }),
  })
).json()) as { operators: { id: string; name: string | null }[] };
show("POST /operators/lookup", answer);
checkEqual(
  "one per distinct id, null for an id the directory does not know",
  answer.operators,
  [
    { id: "bob", name: "Bob Ortiz" },
    { id: "carol", name: null },
  ],
);
const metaOf = async (api: { basePath: string }) =>
  (
    (await (await call(api, "alice", "/meta")).json()) as {
      operatorNames?: boolean;
    }
  ).operatorNames;
checkEqual("the directory was asked once, for each id once", lookups, [
  ["bob", "carol"],
]);
checkEqual("/meta with operatorNames", await metaOf(named), true);
checkEqual("/meta without it", await metaOf(plain), false);

// Bob exports the audit log on both control planes: the export is itself
// an audit entry, with bob as its actor.
for (const api of [named, plain])
  checkEqual(
    `bob's export on ${api.basePath}`,
    (await call(api, "bob", "/audit/export")).status,
    200,
  );

const pageConsole: string[] = [];
const shutdown = async () => {
  await app.close();
};
const view = await openView(chromePath, pageConsole, shutdown);

/** Waits in the page, up to 15 s, for `expression` to be true. */
const until = (expression: string) =>
  view.evaluate<boolean>(`new Promise((resolve) => {
    const deadline = Date.now() + 15000;
    const poll = () => {
      let ok = false;
      try { ok = Boolean(${expression}); } catch {}
      if (ok) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(poll, 50);
    };
    poll();
  })`);
const root = `document.querySelector('[data-bun-ui="security"]')`;
/** The names the audit list shows, with the id each one hovers. */
const shownNames = () =>
  view.evaluate<string[]>(
    `[...${root}.querySelectorAll('[data-testid="audit"] .operator-name')].map((el) => el.textContent.trim() + " / " + el.title)`,
  );

try {
  /* ---------------------------------------------------------------- */
  step("With operatorNames: the audit list names people");

  lookups.length = 0;
  pageLookups.length = 0;
  await view.navigate(`${origin}/host/named/audit`);
  check(
    "bob's entry is named Bob Ortiz",
    await until(
      `[...${root}.querySelectorAll('[data-testid="audit"] .operator-name')].some((el) => el.textContent.includes("Bob Ortiz"))`,
    ),
    await view.evaluate(`${root}?.textContent.slice(0, 300)`),
  );
  const names = await shownNames();
  show("names in the list (text / hover)", names);
  check("with the id on hover", names.includes("Bob Ortiz / bob"), names);
  show("the page's POST /operators/lookup calls", pageLookups);
  checkEqual("every id on the screen in one lookup", pageLookups.length, 1);
  check(
    "bob among them",
    pageLookups[0]?.includes("bob") === true,
    pageLookups,
  );
  checkEqual(
    "answered from the API's cache: the directory was not asked again",
    lookups,
    [],
  );

  /* ---------------------------------------------------------------- */
  step("Without operatorNames: the ids");

  await view.navigate(`${origin}/host/plain/audit`);
  check(
    "bob's entry shows",
    await until(
      `[...${root}.querySelectorAll('[data-testid="audit"] .operator-name')].some((el) => el.textContent.trim() === "bob")`,
    ),
    await view.evaluate(`${root}?.textContent.slice(0, 300)`),
  );
  const ids = await shownNames();
  show("names in the list", ids);
  check(
    "by id, no name anywhere",
    !ids.some((line) => line.includes("Bob Ortiz")),
    ids,
  );

  /* ---------------------------------------------------------------- */
  step("Partners, on a control plane without a partner registry");

  await view.navigate(`${origin}/host/named/partners`);
  check(
    "the section says it serves no partners",
    await until(
      `${root}?.querySelector('[data-testid="partners"]')?.textContent.includes("serves no partners")`,
    ),
    await view.evaluate(`${root}?.textContent.slice(0, 300)`),
  );
  show(
    "what it says",
    await view.evaluate<string>(
      `${root}.querySelector('[data-testid="partners"]').textContent.slice(0, 160)`,
    ),
  );
  checkEqual(
    "and offers no New client",
    await view.evaluate<boolean>(
      `${root}.querySelector('[data-testid="new-partner"]') !== null`,
    ),
    false,
  );
} finally {
  view.close();
  await shutdown();
}

summary();
