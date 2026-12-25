/**
 * The security demo (PR-X2, @bunnery/security plan §11.6): a real control plane
 * (`createSecurityApi`) and the security UI (`securityUi`) on the
 * playground's adapter, a few demo services whose engines run behind
 * agents, and an attacker loop that keeps every screen moving.
 *
 * - **The control plane** at `/security-api`, on an in-memory store, with
 *   agents, alerts (an email channel whose messages this demo keeps, shown
 *   at `/playground/security`) and two-person approvals. Closed by default:
 *   its operators are the playground's better-auth users (`auth.ts`),
 *   through @bunnery/auth's `./security`. `authOperator` is its `authenticate`,
 *   `authOperatorNames` its `operatorNames`;
 *   `admin@playground.test` and the seed's two internal operators are its
 *   owners, and `viewer@playground.test` is bound its `viewer` role.
 * - **Step-up**: `sessionStepUp` is its `stepUp`, so a guarded change
 *   (publishing, a role binding, …) needs a session signed in with a
 *   password and a TOTP code (`factors`, from `sessionFactors()`) within
 *   `STEP_UP_MAX_AGE`; any other is answered `401 step_up_required`, and
 *   the UI opens its own step-up page in a popup (`/security/step-up`,
 *   `ui.stepUpUrl`), where the password and a TOTP code make a new session
 *   and the popup tells the UI so. The page calls @bunnery/auth's
 *   `stepUpHandler` (at `/api/auth-step-up`, on `mountAuth`'s
 *   client-address header), which keeps the tab that asked signed in on its
 *   old session until the code is in, then revokes it.
 * - **The idle timeout**: @bunnery/auth's `authSessions` is its `sessions`, and
 *   the seed turns the timeout on short enough to watch
 *   ({@link IDLE_POLICY}: two minutes, warned 30 s before, then the screen
 *   locks until the operator's password opens it).
 * - **The UI** at `/security`, built from the source (`dev: true`), in the
 *   playground's theme and layout.
 * - **The services**: `shop` (two instances, two agents) and `accounts` in
 *   group `storefront`, and `partner-api` on its own; each instance is an
 *   engine behind `installSecurity` on an adapter of its own that never
 *   listens (the loop calls its `fetch()`), connected to the control plane
 *   by `connectAgent` over the playground adapter's `fetch()` (no network),
 *   its decisions counted and sampled into events the agent posts.
 * - **The seed**: policies at every scope (the managed probe set, the
 *   honeypots, a canary, a counted rule and the ladder, lists by address,
 *   range and country, a dry-run rule, limits per address and per API key,
 *   the sign-in profile), published through the approvals they need; alert
 *   rules; and one dangerous change left waiting for approval.
 * - **The attacker loop** (`PLAYGROUND_SECURITY_INTERVAL_MS`, default
 *   1000; `0` seeds only): normal users every tick, and on their own
 *   cadences a path scan (probes and honeypots), a credential-stuffing
 *   burst, a canary sign-in, a spoofed and a verified crawler, a rotating
 *   IPv6 attacker, list hits, a dry-run rule's would-blocks and an API key's
 *   abuse. The counted rule and the ladder turn the scans into bans the
 *   agents report, and the alert rules fire on them.
 * - **The partner** (`security-partner.ts`): the control plane manages
 *   partner clients (`partnerRegistry`, on the same store), and the seed
 *   makes one, `acme-orders`, with the gateway's settings. The
 *   `partner-api` instance runs its token endpoint and `/partner/orders`,
 *   and the partner calls them every tick, signed, with now and then an
 *   unsigned call, an unknown key and a new address, under the
 *   `partnerFailures` and `partnerNewAddress` alert presets.
 *
 * The UI, the API and the demo's own page answer only a signed-in
 * operator. Never expose the playground all the same (it listens on
 * 127.0.0.1 only, and its operators' password is in its banner).
 */
import type { PlaygroundAuth } from "./auth";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import type { BunRequest, LoggerLike } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import type { Security, SecurityPolicy } from "@bunnery/security";
import type { IntelLookup, IntelRecord } from "@bunnery/security/intel";
import { connectAgent } from "@bunnery/security/agent";
import type { SecurityAgent } from "@bunnery/security/agent";
import {
  analyticsHook,
  analyticsMaintenance,
  analyticsSignalHook,
  createAnalyticsRecorder,
  createEventRing,
  createRedactor,
} from "@bunnery/security/analytics";
import { alertRulePreset, createSecurityApi } from "@bunnery/security/control";
import type { SecurityApi } from "@bunnery/security/control";
import type { SessionPolicy } from "@bunnery/security/control/contract";
import {
  captchaProviders,
  powChallenge,
  solvePowChallenge,
} from "@bunnery/security/challenge";
import type { PowChallengeData } from "@bunnery/security/challenge";
import {
  installSecurity,
  requestSecurity,
  securityProfile,
  uniformAuthResponse,
} from "@bunnery/security/http";
import { partnerRegistry } from "@bunnery/security/partners";
import { memoryStore } from "@bunnery/security/store";
import {
  apiKeyAbuse,
  credentialStuffing,
  crawl,
  fetchTarget,
  ipv6Rotation,
  pathScan,
  runAttack,
  spoofedCrawler,
  staticCrawlerResolver,
} from "@bunnery/security/testing";
import type { Attack } from "@bunnery/security/testing";
import type { I18n } from "@bunnery/i18n";
import { securityStepUpUrl, securityUi } from "@bunnery/ui/security";
import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import {
  authOperator,
  authOperatorNames,
  authSessions,
  sessionStepUp,
  stepUpHandler,
} from "@bunnery/auth/security";
import { INTERNAL_OPERATORS, OPERATORS, STEP_UP_MAX_AGE } from "./auth";
import {
  mountPartnerGateway,
  partnerTick,
  seedPartner,
} from "./security-partner";
import { playgroundUnauthorized, SIGN_IN_PATH } from "./sign-in";
import type { SecurityUi, SecurityUiOptions } from "@bunnery/ui/security";

/** Where the control plane is mounted. */
export const SECURITY_API_BASE = "/security-api";

/** Where the security UI is mounted. */
export const SECURITY_UI_BASE = "/security";

/** The demo's own page: the loop's figures and the alert emails. */
export const SECURITY_DEMO_BASE = "/playground/security";

/**
 * The idle timeout the seed turns on, short enough to watch: two minutes
 * without activity, the warning 30 s before the end, then the screen locks
 * until the operator's password opens it (or they sign out). Change it on
 * the Sessions screen (`/security/sessions`).
 */
export const IDLE_POLICY: SessionPolicy = {
  enabled: true,
  timeout: "2m",
  warnBefore: "30s",
  activity: ["pointer", "keyboard", "navigation", "write"],
  onExpire: "lock",
  unlockWith: "password",
};

/** Who the seed's control-plane calls are made as: one internal operator publishes, another approves. */
type SeedOperator = "security-seed" | "security-reviewer";

/** The fleet's keying secret: the engines' `secret` and the control plane's `bans.secret`. */
const FLEET_SECRET = "playground-security-demo-fleet-secret-0123456789";

/** The proof of work's secret: the demo's CAPTCHA, which needs no account. */
const POW_SECRET = "playground-security-demo-pow-secret-0123456789";

/** Wrong sign-ins from one address before it needs a CAPTCHA token. */
const CAPTCHA_AFTER_FAILURES = 3;

/**
 * Who sends what, by address, so one kind's bans never stop another's:
 * normal users 192.0.2.20–219, the office 192.0.2.10 (an allow entry), the
 * partner 192.0.2.240; spoofed crawlers 203.0.113.10–59, path scans .60–109,
 * credential stuffing .110–169, canary sign-ins .170–189, the blocked range
 * .192/26; the blocked country's addresses 198.51.100.0/24; Googlebot
 * 66.249.66.1; the rotating IPv6 attacker a new /64 under 2001:db8::/32 each
 * run.
 */
/** The demo services, their groups, and how many instances (each with an agent) each runs. */
const SERVICES = [
  { id: "shop", name: "Shop", groups: ["storefront"], instances: 2 },
  { id: "accounts", name: "Accounts", groups: ["storefront"], instances: 1 },
  { id: "partner-api", name: "Partner API", groups: [], instances: 1 },
] as const;

/** A demo service's id. */
type ServiceId = (typeof SERVICES)[number]["id"];

/** What the loop sends, by kind. */
export const LOOP_KINDS = [
  "normal",
  "path-scan",
  "credential-stuffing",
  "canary",
  "spoofed-crawler",
  "verified-crawler",
  "ipv6-rotation",
  "list-hits",
  "dry-run",
  "api-key-abuse",
  "captcha-sign-in",
  "partner",
] as const;

/** A kind of traffic the loop sends. */
export type LoopKind = (typeof LOOP_KINDS)[number];

/** What one kind of traffic did so far. */
export interface KindFigures {
  /** How many times it ran. */
  runs: number;
  /** Requests it sent. */
  requests: number;
  /** Requests refused (a 403, 429 or a dropped connection). */
  refused: number;
}

/** An alert email the control plane sent (kept, newest first, at most 50). */
export interface DemoEmail {
  /** When, epoch ms. */
  readonly at: number;
  /** Its subject. */
  readonly subject: string;
  /** Its text. */
  readonly text: string;
}

/** Options of {@link mountSecurityDemo}. */
export interface SecurityDemoOptions {
  /** The languages the security UI offers, as an app's @bunnery/i18n instance (i18n.ts); unset, English alone. */
  readonly i18n?: I18n;
  /** The loop's tick, ms; `0` seeds and sends nothing. Default 1000. */
  readonly intervalMs?: number;
  /** Where the agents keep their state and artefacts; removed on stop. */
  readonly dataDir: string;
  /** The UI's theme and layout, as the playground's other UIs take them. */
  readonly theme?: SecurityUiOptions["theme"];
  /** The UI's layout. */
  readonly layout?: SecurityUiOptions["layout"];
  /** The UI's logger. Default silent. */
  readonly logger?: LoggerLike;
  /**
   * The playground's better-auth (`createPlaygroundAuth`, seeded): its
   * users are the control plane's operators, its sessions their sign-in
   * and their step-up.
   */
  readonly auth: PlaygroundAuth;
}

/** The mounted demo. */
export interface SecurityDemo {
  /** The control plane. */
  readonly api: SecurityApi;
  /** The UI's base path. */
  readonly uiBase: string;
  /** The UI's server: what the host-shell demo (`embed.ts`) mounts from. */
  readonly ui: SecurityUi;
  /** Each kind of traffic's figures. */
  readonly figures: () => Readonly<Record<LoopKind, KindFigures>>;
  /** How many times the loop's person solved the sign-in CAPTCHA and signed in. */
  readonly captchaPasses: () => number;
  /** The alert emails kept. */
  readonly emails: () => readonly DemoEmail[];
  /** Runs one tick of the loop now (whatever the interval). */
  readonly tick: () => Promise<void>;
  /** Starts the loop's timer (no-op at interval 0) and the analytics rollups (every minute). */
  readonly start: () => void;
  /** Stops the loop, the rollups, the agents, the engines and the control plane, and removes the data. */
  readonly stop: () => Promise<void>;
}

/** An intel lookup that also reports its feeds, as `ipIntel()`'s does (the engine reads it structurally). */
type ReportingIntel = IntelLookup & {
  /** Its feeds' state, for the heartbeat's IP-intel sources. */
  readonly status: () => {
    readonly databases: readonly never[];
    readonly classes: Readonly<Record<string, number>>;
    readonly cached: number;
    readonly feeds: readonly {
      readonly id: string;
      readonly class: string;
      readonly entries: number;
      readonly source: "disk";
      readonly updatedAt: number;
      readonly attemptedAt: number;
      readonly error: undefined;
      readonly dueAt: number;
    }[];
  };
};

/** An address's intel: Google's crawl range, a country to block, the rest elsewhere. */
function demoIntel(): ReportingIntel {
  const loadedAt = Date.now();
  const record = (text: string): IntelRecord => {
    if (text.startsWith("66.249."))
      return { country: "US", asn: 15169, classes: ["crawler:google"] };
    if (text.startsWith("198.51.100."))
      return { country: "KP", asn: 64500, classes: [] };
    if (text.startsWith("2001:db8:"))
      return { country: "NL", asn: 64501, classes: ["hosting"] };
    return { country: "GB", asn: 64496, classes: [] };
  };
  const intel: ReportingIntel = {
    lookup: (address) =>
      record(typeof address === "string" ? address : address.text),
    provides: () => ({
      country: true,
      asn: true,
      classes: new Set(["crawler:google", "hosting"]),
    }),
    ranges: (name) => (name === "crawler:google" ? ["66.249.64.0/19"] : []),
    // What the IP-intel sources panel shows: the demo's one feed, as a
    // loaded range file would report it.
    status: () => ({
      databases: [],
      classes: { "crawler:google": 1, hosting: 1 },
      cached: 0,
      feeds: [
        {
          id: "crawler:google",
          class: "crawler:google",
          entries: 1,
          source: "disk",
          updatedAt: loadedAt,
          attemptedAt: loadedAt,
          error: undefined,
          dueAt: loadedAt + 86_400_000,
        },
      ],
    }),
  };
  return intel;
}

/** The global policy the seed publishes. */
const GLOBAL_POLICY: SecurityPolicy = {
  presets: { not_found_per_minute: "enforce" },
  requestRules: {
    managed: { mode: "enforce" },
    rules: [
      {
        id: "admin-paths",
        when: { path: { prefix: "/admin" } },
        action: "block",
        mode: "dryRun",
      },
    ],
  },
  deception: {
    honeypots: true,
    canaries: [{ id: "backup-admin", user: "backup-admin" }],
  },
  countedRules: [
    {
      id: "probe-scan",
      event: "probe.hit",
      threshold: 3,
      window: "1m",
      action: "ladder",
    },
  ],
  ladder: {
    halfLife: "10m",
    steps: [
      { score: 4, action: "challenge" },
      { score: 8, action: "ban", duration: "10m" },
    ],
    base: "5m",
    factor: 2,
    maxBan: "1h",
  },
  lists: [
    { ip: "192.0.2.10", action: "allow", override: true, reason: "the office" },
    { ip: "203.0.113.192/26", action: "block", reason: "a known botnet range" },
    { country: "KP", action: "block", reason: "not served" },
    {
      ip: "66.249.70.0/24",
      action: "block",
      reason:
        "an old scraper range (it covers Googlebot's: a crawler conflict)",
    },
  ],
};

/** Each scope's policy after global's. */
const SCOPE_POLICIES: readonly (readonly [string, SecurityPolicy])[] = [
  [
    "group:storefront",
    { limits: [{ id: "per-address", limit: 120, window: "1m", key: "ip" }] },
  ],
  [
    "service:accounts",
    {
      limits: [
        {
          id: "sign-in",
          limit: 30,
          window: "1m",
          key: "ip",
          routes: ["POST /login"],
        },
      ],
      // A CAPTCHA only for an address that keeps getting the password wrong.
      captcha: {
        rules: [
          {
            id: "sign-in-captcha",
            profile: "login",
            provider: "pow",
            require: {
              afterFailures: CAPTCHA_AFTER_FAILURES,
              window: "15m",
              for: "15m",
            },
          },
        ],
      },
    },
  ],
  [
    "service:partner-api",
    {
      limits: [
        {
          id: "per-key",
          limit: 60,
          window: "1m",
          key: "apiKey",
          routes: ["/api/*"],
        },
      ],
      apiKeys: { manyAddresses: { limit: 5, window: "10m", mode: "dryRun" } },
    },
  ],
];

/** One answer of the control plane, read. */
interface Answer {
  /** The status. */
  readonly status: number;
  /** The JSON body. */
  readonly body: Record<string, unknown>;
}

/** One running instance of a demo service. */
interface Instance {
  /** Its service. */
  readonly service: ServiceId;
  /** Its engine. */
  readonly security: Security<BunRequest>;
  /** Its app, never listening. */
  readonly app: BunHttpAdapter;
  /** Its agent. */
  readonly agent: SecurityAgent;
}

/** A demo service's app: its pages, its sign-in and its API, behind its engine. */
async function serviceApp(
  security: Security<BunRequest>,
): Promise<BunHttpAdapter> {
  const app = new BunHttpAdapter(0, { logger: () => {} });
  // The CAPTCHA token may come in the parsed body, as `captchaToken`.
  await installSecurity(app, security, { logger: () => {} });
  for (const path of [
    "/",
    "/pricing",
    "/products",
    "/products/:id",
    "/robots.txt",
  ])
    app.get(path, (_req, res) => res.send("ok"));
  // A staff page: the dry-run rule would block it (and records that it would).
  app.get("/admin/*", (_req, res) => res.send("the staff pages"));
  app.post(
    "/login",
    securityProfile("login"),
    uniformAuthResponse({ minResponseMs: 1 }),
    (req, res) => {
      const body = req.body as { password?: unknown } | undefined;
      if (body?.password === "correct horse") return res.json({ ok: true });
      // A wrong password counts towards the sign-in CAPTCHA.
      const facts = requestSecurity(req)?.facts;
      if (facts !== undefined) void security.signal(facts, "auth.failure");
      return res.status(401).json({ error: "wrong password" });
    },
  );
  app.get("/api/orders", (req, res) =>
    req.get("x-api-key") === undefined
      ? res.status(401).json({ error: "an API key is needed" })
      : res.json({ orders: [] }),
  );
  return app;
}

/** See the module's description. */
export async function mountSecurityDemo(
  app: BunHttpAdapter,
  options: SecurityDemoOptions,
): Promise<SecurityDemo> {
  const intervalMs = options.intervalMs ?? 1000;
  mkdirSync(options.dataDir, { recursive: true });
  const bundleKey = generateKeyPairSync("ed25519");
  const auditKey = generateKeyPairSync("ed25519");
  const emails: DemoEmail[] = [];
  const { auth } = options.auth;
  const [adminOperator, viewerOperator] = OPERATORS;
  const store = memoryStore();
  // The partner clients and the gateway's settings, in the same store; the
  // control plane manages them, the partner-api instance's gateway reads them.
  const partners = partnerRegistry({ store, logger: noopLogger });
  // The rollups: without them the hour and day tiers stay empty, and the
  // analytics page's 24-hour range shows this hour alone (#933).
  const maintenance = analyticsMaintenance(store, { interval: "1m" });
  // The routes the UI's step-up page calls, with the client's address in
  // the header mountAuth uses (auth.ts), so better-auth's limiter counts
  // each operator's attempts apart.
  const stepUpRoutes = stepUpHandler(auth, {
    clientIpHeader: DEFAULT_CLIENT_IP_HEADER,
  });
  app.use(stepUpRoutes.basePath, stepUpRoutes.router);
  const api = createSecurityApi({
    store,
    // The session's user is the operator; no session is a 401.
    authenticate: authOperator(auth),
    // Every screen names who acted (the audit, approvals, versions…), from
    // the same users, in one query per lookup.
    operatorNames: authOperatorNames(auth),
    owners: [
      options.auth.userId(adminOperator.email),
      options.auth.userId(INTERNAL_OPERATORS["security-seed"]),
      options.auth.userId(INTERNAL_OPERATORS["security-reviewer"]),
    ],
    // A guarded change needs a session signed in within STEP_UP_MAX_AGE,
    // with a password and a TOTP code: the factors sessionFactors() records
    // on the session (auth.ts). An older session, or one made another way
    // (an admin's impersonation, say), is asked to step up.
    stepUp: sessionStepUp(auth, {
      maxAge: STEP_UP_MAX_AGE,
      factors: [["password", "totp"]],
      // The UI's own step-up page (`ui.stepUpUrl`, below), known before the
      // UI is made from this API.
      challenge: securityStepUpUrl(SECURITY_UI_BASE),
    }),
    // The idle timeout's hooks: the better-auth session ended on a sign-out,
    // the account's password checked on an unlock. The seed turns it on.
    sessions: authSessions(auth),
    approvals: "two-person",
    signing: { keyId: "sk_demo", privateKey: bundleKey.privateKey },
    audit: {
      signing: { keyId: "ak_demo", privateKey: auditKey.privateKey },
      allowNoExternalCheckpoints: true,
    },
    bans: { secret: FLEET_SECRET },
    agents: {
      allowEphemeralStore: true,
      heartbeatInterval: "10s",
      artefacts: { dir: join(options.dataDir, "artefacts") },
    },
    alerts: {
      evaluateIntervalMs: 15_000,
      email: (message) => {
        emails.unshift({
          at: Date.now(),
          subject: message.subject,
          text: message.text,
        });
        emails.length = Math.min(emails.length, 50);
        return Promise.resolve();
      },
    },
    partners,
    basePath: SECURITY_API_BASE,
    docs: { title: "Playground security API" },
    logger: noopLogger,
  });
  app.use(api.basePath, api.router);
  const ui = securityUi({
    api,
    basePath: SECURITY_UI_BASE,
    title: "bunnery playground: security",
    dev: true,
    // Closed by default: the shell and the bundle only for a signed-in operator.
    authorize: options.auth.uiAuthorize,
    unauthorized: playgroundUnauthorized,
    // Its own step-up page, over the handler above.
    stepUp: { endpoint: stepUpRoutes.basePath },
    logger: options.logger ?? noopLogger,
    ...(options.theme === undefined ? {} : { theme: options.theme }),
    ...(options.layout === undefined ? {} : { layout: options.layout }),
    ...(options.i18n === undefined ? {} : { i18n: options.i18n }),
  });
  app.use(ui.basePath, ui.router);

  /** A call to the control plane through the adapter's `fetch()`, as one of the seed's internal operators. */
  const call = async (
    method: string,
    path: string,
    body?: unknown,
    operator: SeedOperator = "security-seed",
  ): Promise<Answer> => {
    const response = await app.fetch(`${api.basePath}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        "x-bun-security-csrf": "1",
        ...(await options.auth.internalHeaders(operator)),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: text === "" ? {} : (JSON.parse(text) as Record<string, unknown>),
    };
  };
  /** Fails the seed on an answer it did not expect. */
  const expect = (
    answer: Answer,
    statuses: readonly number[],
    what: string,
  ) => {
    if (!statuses.includes(answer.status))
      throw new Error(
        `the security demo's seed: ${what} answered ${answer.status} ${JSON.stringify(answer.body)}`,
      );
    return answer;
  };
  /** Saves and publishes `policy` at `scope`; a change approvals hold is approved by the reviewer. */
  const publish = async (scope: string, policy: SecurityPolicy) => {
    const read = (await call("GET", `/policies/${scope}`)).body as {
      draft: { revision: number } | null;
      head: { id: string } | null;
    };
    expect(
      await call("PUT", `/policies/${scope}/draft`, {
        policy,
        revision: read.draft?.revision ?? null,
      }),
      [200],
      `the ${scope} draft`,
    );
    const published = expect(
      await call("POST", `/policies/${scope}/publish`, {
        expectedHead: read.head?.id ?? null,
        message: "the playground's seed",
      }),
      [200, 202],
      `the ${scope} publish`,
    );
    if (published.status === 202) {
      const approval = published.body as { id: string; revision: number };
      expect(
        await call(
          "POST",
          `/approvals/${approval.id}/approve`,
          { revision: approval.revision, reason: "the playground's seed" },
          "security-reviewer",
        ),
        [200],
        `the ${scope} approval`,
      );
    }
  };

  // ── The seed ────────────────────────────────────────────────────────────
  expect(
    await call("POST", "/groups", { id: "storefront", name: "Storefront" }),
    [201],
    "the storefront group",
  );
  for (const service of SERVICES) {
    expect(
      await call("POST", "/services", {
        id: service.id,
        name: service.name,
        groups: [...service.groups],
        environment: "production",
        topology: "c",
      }),
      [201],
      `service ${service.id}`,
    );
  }
  await publish("global", GLOBAL_POLICY);
  for (const [scope, policy] of SCOPE_POLICIES) await publish(scope, policy);
  // The alert rules, to an email channel this demo keeps.
  expect(
    await call("POST", "/alerts/channels", {
      id: "ops-email",
      name: "Ops (kept by the playground)",
      type: "email",
      to: ["ops@playground.invalid"],
      receives: { kinds: ["*"] },
    }),
    [201],
    "the alert channel",
  );
  const rules = [
    {
      id: "ban-storm",
      title: "Automatic bans piling up",
      severity: "warning",
      condition: {
        type: "banStorm",
        windowMs: 300_000,
        value: 3,
        source: "auto",
      },
    },
    {
      id: "rule-tripped",
      title: "A rule tripped repeatedly",
      severity: "warning",
      condition: {
        type: "threshold",
        metric: "rules",
        groupBy: "rule",
        windowMs: 600_000,
        value: 20,
      },
    },
    {
      id: "canary-used",
      title: "Canary used",
      severity: "critical",
      condition: {
        type: "threshold",
        metric: "rules",
        groupBy: "rule",
        prefix: "canary:",
        windowMs: 300_000,
        value: 1,
      },
    },
    {
      id: "address-refused",
      title: "An address refused heavily",
      severity: "info",
      condition: {
        type: "threshold",
        metric: "top.refused",
        dims: { kind: "ip" },
        groupBy: "subject",
        windowMs: 600_000,
        value: 30,
      },
    },
  ];
  for (const { id, ...rule } of rules) {
    expect(
      await call("PUT", `/alerts/rules/${id}`, {
        ...rule,
        scope: "global",
        channels: ["ops-email"],
        revision: null,
      }),
      [200, 201],
      `alert rule ${id}`,
    );
  }
  for (const [id, preset] of [
    ["partner-failures", "partnerFailures"],
    ["partner-new-address", "partnerNewAddress"],
  ] as const) {
    const { condition, title, severity } = alertRulePreset(preset, {
      id,
      scope: "global",
      channels: ["ops-email"],
    });
    expect(
      await call("PUT", `/alerts/rules/${id}`, {
        title,
        severity,
        condition,
        scope: "global",
        channels: ["ops-email"],
        revision: null,
      }),
      [200, 201],
      `alert rule ${id}`,
    );
  }
  // The partner: the gateway's settings and its client, made through the
  // control plane (security-partner.ts).
  const partner = await seedPartner({
    call: (method, path, body) => call(method, path, body),
    expect,
    approve: async (held, what) => {
      const approval = held.body as { id: string; revision: number };
      expect(
        await call(
          "POST",
          `/approvals/${approval.id}/approve`,
          { revision: approval.revision, reason: "the playground's seed" },
          "security-reviewer",
        ),
        [200],
        `${what}'s approval`,
      );
    },
  });
  // The agents, one per instance, and their engines.
  const instances: Instance[] = [];
  for (const service of SERVICES) {
    for (let n = 1; n <= service.instances; n++) {
      const id = `${service.id}-${n}`;
      const created = expect(
        await call("POST", "/agents", { id, service: service.id }),
        [201],
        `agent ${id}`,
      ).body as { secret: string };
      const recorder = createAnalyticsRecorder({ service: service.id });
      const ring = createEventRing({
        // The caps' warnings would flood the playground's terminal.
        logger: () => {},
        service: service.id,
        recorder,
        sampleAllows: 0.05,
      });
      const security = createSecurity<BunRequest>({
        policy: { service: service.id },
        secret: FLEET_SECRET,
        intel: demoIntel(),
        // No real DNS: an address outside Google's range has no name.
        resolver: staticCrawlerResolver(),
        identify: (req) => {
          const body = req.body as { username?: unknown } | undefined;
          const apiKey = req.get("x-api-key");
          // The signed-in user, as the app's session would name it.
          const user = req.get("x-demo-user");
          return {
            ...(typeof body?.username === "string"
              ? { username: body.username }
              : {}),
            ...(user === undefined || user === null ? {} : { user }),
            ...(apiKey === undefined || apiKey === null
              ? {}
              : { apiKey, apiKeyPlan: "partner" }),
          };
        },
        onDecision: analyticsHook({
          recorder,
          ring,
          redactor: createRedactor(),
        }),
        onSignal: analyticsSignalHook({ recorder }),
        captcha: captchaProviders({
          pow: powChallenge({ secret: POW_SECRET }),
        }),
        logger: () => {},
      });
      const agent = connectAgent({
        url: `http://playground.internal${api.basePath}`,
        agent: id,
        secret: created.secret,
        service: service.id,
        publicKeys: { sk_demo: bundleKey.publicKey },
        security,
        stateFile: join(options.dataDir, `${id}.state.json`),
        artefactDir: join(options.dataDir, `${id}-artefacts`),
        pollInterval: "5s",
        banPollInterval: "2s",
        heartbeatInterval: "10s",
        nudge: false,
        events: { ring, recorder },
        fetch: (url, init) => app.fetch(new Request(url, init)),
        logger: () => {},
      });
      await agent.ready;
      const instanceApp = await serviceApp(security);
      if (service.id === "partner-api")
        await mountPartnerGateway(instanceApp, {
          registry: partners,
          security,
          recorder,
          ring,
        });
      instances.push({
        service: service.id,
        security,
        app: instanceApp,
        agent,
      });
    }
  }
  // The viewer reads every screen and changes nothing: the built-in
  // `viewer` role on every scope.
  {
    const bound = expect(
      await call("POST", "/role-bindings", {
        operator: options.auth.userId(viewerOperator.email),
        role: "viewer",
        scope: "global",
      }),
      [201, 202],
      "the viewer's role",
    );
    if (bound.status === 202) {
      const approval = bound.body as { id: string; revision: number };
      expect(
        await call(
          "POST",
          `/approvals/${approval.id}/approve`,
          { revision: approval.revision, reason: "the playground's seed" },
          "security-reviewer",
        ),
        [200],
        "the viewer's role approval",
      );
    }
  }
  // The idle timeout, short enough to watch (IDLE_POLICY). A change of it
  // is always an approval under two-person approvals.
  {
    const saved = expect(
      await call("PUT", "/session-policy", {
        policy: IDLE_POLICY,
        revision: null,
      }),
      [202],
      "the idle timeout",
    );
    const approval = saved.body as { id: string; revision: number };
    expect(
      await call(
        "POST",
        `/approvals/${approval.id}/approve`,
        { revision: approval.revision, reason: "the playground's seed" },
        "security-reviewer",
      ),
      [200],
      "the idle timeout's approval",
    );
  }
  // One dangerous change left waiting for a second operator: the reviewer
  // turns the dry-run rule on, for the browser's operator to approve.
  {
    const read = (
      await call("GET", "/policies/global", undefined, "security-reviewer")
    ).body as {
      draft: { revision: number } | null;
      head: { id: string } | null;
    };
    const enforced: SecurityPolicy = {
      ...GLOBAL_POLICY,
      requestRules: {
        ...GLOBAL_POLICY.requestRules,
        rules: [{ ...GLOBAL_POLICY.requestRules!.rules![0], mode: "enforce" }],
      },
    };
    expect(
      await call(
        "PUT",
        "/policies/global/draft",
        { policy: enforced, revision: read.draft?.revision ?? null },
        "security-reviewer",
      ),
      [200],
      "the waiting change's draft",
    );
    expect(
      await call(
        "POST",
        "/policies/global/publish",
        {
          expectedHead: read.head?.id ?? null,
          message: "enforce the admin-paths rule (waiting for your approval)",
        },
        "security-reviewer",
      ),
      [202],
      "the waiting change",
    );
  }

  // ── The attacker loop ───────────────────────────────────────────────────
  const figures = Object.fromEntries(
    LOOP_KINDS.map((kind) => [kind, { runs: 0, requests: 0, refused: 0 }]),
  ) as Record<LoopKind, KindFigures>;
  let tickNumber = 0;
  /** The instances of `service`, taken in turn. */
  const pick = (service: ServiceId): Instance => {
    const of = instances.filter((i) => i.service === service);
    return of[tickNumber % of.length];
  };
  /** Sends `attack` to `instance`, counting it under `kind`. */
  const send = async (kind: LoopKind, instance: Instance, attack: Attack) => {
    const result = await runAttack(attack, fetchTarget(instance.app));
    const figure = figures[kind];
    figure.runs += 1;
    figure.requests += result.sent;
    figure.refused += result.refused;
  };
  /** A request list from requests. */
  const requests = (name: string, list: Attack["requests"]): Attack => ({
    name,
    requests: list,
  });
  let captchaPasses = 0;
  /** A sign-in JSON body. */
  const signInBody = (
    username: string,
    password: string,
    captchaToken?: string,
  ) => JSON.stringify({ username, password, captchaToken });
  /**
   * A bot guesses passwords from one address until it is asked for a CAPTCHA
   * it never solves; then a person on another address gets it wrong too,
   * solves the proof of work and signs in.
   */
  const captchaSignIn = async (t: number) => {
    const accounts = pick("accounts");
    const headers = { "content-type": "application/json" };
    const guesses = Array.from(
      { length: CAPTCHA_AFTER_FAILURES + 3 },
      (_, n) => ({
        method: "POST",
        path: "/login",
        client: `2001:db8:cafe:${t.toString(16)}::1`,
        headers,
        body: signInBody(`member${t}@example.com`, `guess-${n}`),
      }),
    );
    await send("captcha-sign-in", accounts, requests("captcha-bot", guesses));
    const person = `2001:db8:beef:${t.toString(16)}::1`;
    const target = fetchTarget(accounts.app);
    const figure = figures["captcha-sign-in"];
    const signIn = async (password: string, token?: string) => {
      const response = await target({
        method: "POST",
        path: "/login",
        client: person,
        headers,
        body: signInBody(`person${t}@example.com`, password, token),
      });
      figure.requests += 1;
      if (response.status === 403 || response.status === 429)
        figure.refused += 1;
      return response;
    };
    for (let n = 0; n < CAPTCHA_AFTER_FAILURES; n++) await signIn("not it");
    const asked = (await (await signIn("correct horse")).json()) as {
      captcha?: { providers?: { data?: PowChallengeData }[] };
    };
    const data = asked.captcha?.providers?.[0]?.data;
    const token = data === undefined ? undefined : solvePowChallenge(data);
    if ((await signIn("correct horse", token)).status === 200)
      captchaPasses += 1;
  };
  const tick = async () => {
    tickNumber += 1;
    const t = tickNumber;
    const user = (n: number) => `192.0.2.${20 + ((t * 7 + n) % 200)}`;
    // Normal users on every service.
    await send(
      "normal",
      pick("shop"),
      requests("browsing", [
        { path: "/", client: user(1) },
        { path: `/products/${t % 40}`, client: user(1) },
        { path: "/pricing", client: user(2) },
      ]),
    );
    await send(
      "normal",
      pick("accounts"),
      requests("signing-in", [
        {
          method: "POST",
          path: "/login",
          client: user(3),
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            username: `user${t % 30}@example.com`,
            password: "correct horse",
          }),
        },
      ]),
    );
    await send(
      "normal",
      pick("partner-api"),
      requests("partner-calls", [
        {
          path: "/api/orders",
          client: "192.0.2.240",
          headers: { "x-api-key": "pk_partner_good" },
        },
      ]),
    );
    // The office reaches the admin pages (an allow entry); a visitor trips the dry-run rule.
    if (t % 4 === 0)
      await send(
        "dry-run",
        pick("shop"),
        requests("admin-visit", [{ path: "/admin/reports", client: user(4) }]),
      );
    if (t % 5 === 0)
      await send(
        "list-hits",
        pick("shop"),
        requests("listed", [
          { path: "/admin/reports", client: "192.0.2.10" },
          { path: "/", client: `203.0.113.${200 + (t % 50)}` },
          { path: "/pricing", client: `198.51.100.${1 + (t % 200)}` },
        ]),
      );
    if (t % 3 === 0)
      await send(
        "verified-crawler",
        pick("shop"),
        crawl({
          client: "66.249.66.1",
          paths: ["/", `/products/${t % 40}`, `/old/page-${t}`],
        }),
      );
    if (t % 7 === 0)
      await send(
        "spoofed-crawler",
        pick("shop"),
        spoofedCrawler({ client: `203.0.113.${10 + (t % 50)}` }),
      );
    if (t % 9 === 0)
      await send(
        "path-scan",
        pick("shop"),
        pathScan({ client: `203.0.113.${60 + (t % 50)}`, count: 8 }),
      );
    if (t % 11 === 0)
      await send(
        "ipv6-rotation",
        pick("shop"),
        ipv6Rotation({
          count: 150,
          path: "/products",
          prefix: `2001:db8:${(t % 100).toString(16)}:1`,
        }),
      );
    if (t % 13 === 0)
      await send(
        "credential-stuffing",
        pick("accounts"),
        credentialStuffing({
          count: 40,
          client: `203.0.113.${110 + (t % 60)}`,
        }),
      );
    if (t % 17 === 0)
      await send(
        "api-key-abuse",
        pick("partner-api"),
        apiKeyAbuse({
          key: "pk_partner_leaked",
          count: 80,
          path: "/api/orders",
        }),
      );
    if (t % 30 === 0)
      await send(
        "canary",
        pick("accounts"),
        requests("canary-sign-in", [
          {
            method: "POST",
            path: "/login",
            client: `203.0.113.${170 + (t % 20)}`,
            headers: {
              "content-type": "application/json",
              // The session a stolen backup account opens: the canary.
              "x-demo-user": "backup-admin",
            },
            body: JSON.stringify({
              username: "backup-admin",
              password: "letmein",
            }),
          },
          // The canary banned its address: the next request is refused.
          { path: "/", client: `203.0.113.${170 + (t % 20)}` },
        ]),
      );
    if (t % 6 === 0) await captchaSignIn(t);
    // The partner's OAuth client, every tick.
    {
      const sent = await partnerTick(pick("partner-api").app, partner, t);
      const figure = figures.partner;
      figure.runs += 1;
      figure.requests += sent.requests;
      figure.refused += sent.refused;
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;
  let stopped = false;
  const schedule = () => {
    if (stopped || intervalMs <= 0) return;
    timer = setTimeout(() => {
      running = tick()
        .catch((error: unknown) => {
          process.stderr.write(
            `security demo: a tick failed: ${String(error)}\n`,
          );
        })
        .finally(schedule);
    }, intervalMs);
  };

  /** Whether `req` carries a better-auth session: the demo's own page is closed by default too. */
  const signedIn = async (req: BunRequest): Promise<boolean> =>
    (await auth.api.getSession({ headers: req.request.headers })) !== null;

  // The demo's own page: the loop's figures and the alert emails kept.
  app.get(`${SECURITY_DEMO_BASE}/status`, async (req, res) => {
    if (!(await signedIn(req))) {
      res.status(401).json({ error: "sign in first" });
      return;
    }
    res.json({ tick: tickNumber, figures, emails });
  });
  app.get(SECURITY_DEMO_BASE, async (req, res) => {
    if (!(await signedIn(req))) {
      res.redirect(
        303,
        `${SIGN_IN_PATH}?returnTo=${encodeURIComponent(SECURITY_DEMO_BASE)}`,
      );
      return;
    }
    const rows = LOOP_KINDS.map(
      (kind) =>
        `<tr><th scope="row">${kind}</th><td>${figures[kind].runs}</td><td>${figures[kind].requests}</td><td>${figures[kind].refused}</td></tr>`,
    ).join("");
    const mails = emails
      .map(
        (mail) =>
          `<li><strong>${escapeHtml(mail.subject)}</strong> <small>${new Date(mail.at).toISOString()}</small><pre>${escapeHtml(mail.text)}</pre></li>`,
      )
      .join("");
    res.set("content-type", "text/html; charset=utf-8");
    res.send(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="5"><title>Security demo</title></head><body><h1>The security demo</h1><p><a href="${SECURITY_UI_BASE}">Open the security UI</a> · tick ${tickNumber}</p><table><thead><tr><th>Kind</th><th>Runs</th><th>Requests</th><th>Refused</th></tr></thead><tbody>${rows}</tbody></table><h2>Alert emails</h2><ul>${mails || "<li>None yet: the alert rules are evaluated every 15 s.</li>"}</ul></body></html>`,
    );
  });

  return {
    api,
    uiBase: ui.basePath,
    ui,
    figures: () => figures,
    captchaPasses: () => captchaPasses,
    emails: () => emails,
    tick,
    start: () => {
      maintenance.start();
      schedule();
    },
    stop: async () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      await running;
      await maintenance.stop();
      for (const instance of instances) {
        await instance.agent.close();
        instance.security.close();
      }
      api.live.close();
      api.close();
      partners.close();
      rmSync(options.dataDir, { recursive: true, force: true });
    },
  };
}

/** `text` safe in HTML. */
function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
