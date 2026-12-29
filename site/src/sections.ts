import { readFileSync } from "node:fs";
import { join } from "node:path";

/** What the whole site says about itself. */
export const SITE = {
  name: "bunnery",
  /** Where the site lives. Canonical links, the sitemap and previews use it. */
  url: "https://bunnery.kingsleyweb.net",
  repo: "https://github.com/bunnery/bunnery",
  author: "Okafor Obinna",
} as const;

/** One package's part of the site, at `/<slug>/`. */
export interface Section {
  /** The first part of every address in the section. Permanent. */
  slug: string;
  /** The package's name as the site shows it (`@bunnery/jobs`): menus, crumbs, headings and cards. */
  package: string;
  /** What a reader wants done, as an answer to the home page's question. */
  job: string;
  /** One sentence for the section's own page and for search engines. */
  about: string;
  /** Which of the home page's {@link AREAS} the package sits in. */
  area: Area["id"];
  /** What it gives you, for the home page: two or three short phrases. */
  gives: string[];
  /** The menu, in reading order. A page is named by its address after `/<slug>/`. */
  menu: { title: string; pages: string[] }[];
}

/** A group of packages on the home page, by the kind of work they do. */
export interface Area {
  id: "requests" | "door" | "work" | "callers";
  /** Its heading. */
  title: string;
}

/** The home page's groups, in the order it shows them. */
export const AREAS: readonly Area[] = [
  { id: "requests", title: "Build the API" },
  { id: "door", title: "Guard the door" },
  { id: "work", title: "Work later, keep data" },
  { id: "callers", title: "Call it and watch it" },
];

/** Every package. One with an empty menu has no guides yet, and links to its README. */
export const sections: Section[] = [
  {
    slug: "security",
    package: "@bunnery/security",
    job: "Refuse bots and password guessing",
    about:
      "Guides to @bunnery/security, which refuses password guessing, bots and floods of requests before they reach your Bun server's code.",
    area: "door",
    gives: [
      "Rate limits, bans, allow and deny lists",
      "Checks for bots, crawlers and sign-in guessing",
      "A dry run before anything is refused",
    ],
    menu: [
      { title: "Start here", pages: ["quick-start", "ai-agents"] },
      {
        title: "The course",
        pages: [
          "course/protect-one-route",
          "course/who-is-calling",
          "course/allow-and-deny",
          "course/rate-limits",
          "course/bans",
          "course/try-it-safely",
          "course/simulate-an-attack",
          "course/control-plane",
          "course/approvals",
        ],
      },
      {
        title: "One idea at a time",
        pages: [
          "behind-a-proxy",
          "allow-and-deny",
          "rate-limits",
          "bans",
          "offence-score",
          "presets",
          "request-rules",
          "sign-in",
          "challenges",
          "captcha-providers",
          "api-keys",
          "crawlers",
          "dry-run",
          "shared-state",
          "control-plane",
          "partners",
        ],
      },
      {
        title: "How to: rate limits",
        pages: [
          "how-to/limit-one-route",
          "how-to/limit-per-user",
          "how-to/limit-by-api-key",
          "how-to/fast-limits-across-servers",
          "how-to/limit-expensive-requests",
          "how-to/limit-requests-in-flight",
          "how-to/limit-websocket-messages",
          "how-to/limit-password-reset-requests",
          "how-to/limit-two-factor-code-guesses",
          "how-to/sliding-or-fixed-window",
        ],
      },
      {
        title: "How to: sign-in and sign-up",
        pages: [
          "how-to/stop-password-guessing",
          "how-to/stop-sms-pumping",
          "how-to/block-disposable-email-sign-ups",
          "how-to/refuse-breached-passwords",
          "how-to/ask-for-2fa-when-attacked",
          "how-to/ban-a-user-account",
          "how-to/catch-a-password-spray",
          "how-to/hide-which-accounts-exist",
        ],
      },
      {
        title: "How to: request hygiene",
        pages: [
          "how-to/limit-request-body-size",
          "how-to/add-security-headers",
          "how-to/stop-csrf-attacks",
          "how-to/block-an-address-on-one-route",
          "how-to/hide-stack-traces",
          "how-to/protect-a-webhook",
        ],
      },
      {
        title: "How to: bots, scanners and networks",
        pages: [
          "how-to/add-a-honeypot-field",
          "how-to/allow-or-block-ai-crawlers",
          "how-to/block-tor-exit-nodes",
          "how-to/detect-bots-by-their-headers",
          "how-to/block-a-country",
          "how-to/block-an-asn",
          "how-to/challenge-cloud-traffic",
          "how-to/let-googlebot-through",
          "how-to/catch-scanners-with-a-honeypot",
          "how-to/ban-an-address-from-code",
          "how-to/plant-a-canary-api-key",
          "how-to/refuse-unknown-host-headers",
          "how-to/check-a-policy-in-your-editor",
        ],
      },
      {
        title: "How to: CAPTCHA",
        pages: [
          "how-to/use-hcaptcha",
          "how-to/use-recaptcha-v3",
          "how-to/use-turnstile",
          "how-to/use-recaptcha-enterprise",
          "how-to/use-friendly-captcha",
          "how-to/add-a-captcha-to-a-form",
          "how-to/show-a-captcha-widget",
          "how-to/captcha-after-failed-sign-ins",
          "how-to/when-the-captcha-is-down",
          "how-to/write-a-captcha-provider",
          "how-to/verify-partner-calls-in-nestjs",
        ],
      },
      {
        title: "With other packages",
        pages: [
          "how-to/retry-after-a-captcha",
          "how-to/deliver-alerts-through-a-job-queue",
          "how-to/refresh-ip-lists-on-a-schedule",
        ],
      },
      {
        title: "Test",
        pages: [
          "how-to/test-against-a-path-scan",
          "how-to/test-captchas-offline",
        ],
      },
      {
        title: "Deploy",
        pages: [
          "go-live",
          "how-to/rotate-the-security-secret",
          "how-to/encrypt-store-secrets",
          "how-to/push-a-policy-to-many-servers",
          "how-to/protect-several-apis-on-one-host",
          "how-to/connect-agents-with-certificates",
          "how-to/expose-the-security-admin",
          "how-to/set-up-a-break-glass-account",
        ],
      },
      {
        title: "How to: policy and operations",
        pages: [
          "how-to/keep-the-policy-in-a-file",
          "how-to/send-security-alerts",
          "how-to/record-security-events",
          "how-to/check-the-audit-log",
          "how-to/trust-your-own-services",
          "how-to/keep-bans-to-one-service",
          "how-to/preview-a-rule-change",
          "how-to/publish-policy-versions",
          "how-to/recognise-a-service-by-certificate",
          "how-to/share-rules-with-groups",
        ],
      },
      {
        title: "When it goes wrong",
        pages: ["how-to/find-out-why-a-request-was-blocked", "mistakes"],
      },
      {
        title: "Partners",
        pages: [
          "how-to/build-a-token-endpoint",
          "how-to/bind-partner-tokens",
          "how-to/require-signed-partner-calls",
          "how-to/rotate-partner-credentials",
          "how-to/store-partner-clients",
          "how-to/alert-on-partner-failures",
        ],
      },
      {
        title: "Reference",
        pages: [
          "reference/serving",
          "reference/client-identity",
          "reference/lists",
          "reference/limits",
          "reference/bans",
          "reference/request-rules",
          "reference/sign-in",
          "reference/intel",
          "reference/partners",
          "reference/policy",
          "reference/shared-state",
          "reference/testing",
          "reference/control-plane",
          "reference/analytics",
          "reference/agents",
        ],
      },
    ],
  },
  {
    slug: "jobs",
    package: "@bunnery/jobs",
    job: "Run work later, or every night",
    about:
      "Guides to @bunnery/jobs, which runs work outside the request that asked for it: queues, workers, schedules and retries for a Bun app, on memory, files, Redis or SQL.",
    area: "work",
    gives: [
      "Queues, workers, retries and flows",
      "Schedules, such as every night at two",
      "Kept in memory, files, Redis or SQL",
    ],
    menu: [
      { title: "Start here", pages: ["quick-start", "ai-agents"] },
      {
        title: "One idea at a time",
        pages: [
          "queues",
          "workers",
          "schedules",
          "retries",
          "flows",
          "runner",
          "storage",
          "events",
          "management",
          "scaling",
          "registry",
          "typed-jobs",
          "where-jobs-run",
          "remote-workers",
          "summoning",
          "analytics",
          "namespaces",
          "compare",
        ],
      },
      {
        title: "How to: add and run jobs",
        pages: [
          "how-to/accept-work-over-http",
          "how-to/delay-a-job",
          "how-to/send-emails-in-the-background",
          "how-to/add-many-jobs-at-once",
          "how-to/report-job-progress",
          "how-to/stop-duplicate-jobs",
          "how-to/debounce-jobs",
          "how-to/throttle-jobs",
          "how-to/validate-job-data",
          "how-to/define-jobs-by-name-at-run-time",
          "how-to/list-every-job-a-service-defines",
          "how-to/limit-calls-to-an-api",
          "how-to/limit-jobs-of-one-kind",
          "how-to/pause-a-queue",
          "how-to/cancel-a-running-job",
          "how-to/run-a-pipeline-across-queues",
        ],
      },
      {
        title: "When jobs fail",
        pages: [
          "how-to/dead-letter-queue",
          "how-to/retry-after-a-rate-limit",
          "how-to/change-retry-settings-without-a-deploy",
          "how-to/recover-from-a-crashed-worker",
          "how-to/alert-when-a-job-fails",
        ],
      },
      {
        title: "Schedules and scripts",
        pages: [
          "how-to/run-a-task-every-night",
          "how-to/run-one-schedule-on-several-servers",
          "how-to/schedule-in-plain-english",
          "how-to/teach-schedules-new-words",
          "how-to/schedule-per-time-zone",
          "how-to/check-a-cron-expression",
          "how-to/run-a-script-on-demand",
          "how-to/stop-a-stuck-script",
          "how-to/read-a-scripts-logs",
          "how-to/control-a-runner-from-another-process",
          "how-to/split-a-nightly-script-into-jobs",
        ],
      },
      {
        title: "Watch and manage",
        pages: [
          "how-to/watch-live-events",
          "how-to/encrypt-live-job-events",
          "how-to/build-a-queue-dashboard",
          "how-to/search-jobs",
          "how-to/see-which-worker-ran-a-job",
          "how-to/reconfigure-running-workers",
          "how-to/add-jobs-over-http",
          "how-to/serve-the-jobs-api-docs",
          "how-to/call-the-jobs-api-with-a-typed-client",
          "how-to/manage-typed-jobs-over-http",
          "how-to/log-jobs-with-pino",
          "how-to/export-queue-metrics-to-prometheus",
          "how-to/health-check-job-workers",
        ],
      },
      {
        title: "How to",
        pages: [
          "how-to/run-jobs-you-do-not-trust",
          "how-to/run-jobs-in-another-language",
          "how-to/run-an-executor-over-tcp",
          "how-to/let-executors-dial-in",
          "how-to/let-executors-dial-in-to-bun-serve",
          "how-to/drain-a-worker-gateway",
          "how-to/health-check-a-worker-gateway",
          "how-to/require-isolated-executors",
        ],
      },
      {
        title: "Store",
        pages: [
          "how-to/use-redis",
          "how-to/use-postgres",
          "how-to/use-mysql",
          "how-to/use-mongodb",
          "how-to/use-sqlite",
          "how-to/update-job-tables",
          "how-to/survive-a-database-failover",
        ],
      },
      {
        title: "Run jobs elsewhere",
        pages: [
          "how-to/run-jobs-on-a-serverless-function",
          "how-to/run-remote-jobs-on-cloudflare-workers",
          "how-to/run-remote-jobs-on-aws-lambda",
          "how-to/run-remote-jobs-on-azure-functions",
          "how-to/run-remote-jobs-on-node",
          "how-to/run-jobs-in-python",
          "how-to/run-jobs-in-kotlin",
          "how-to/write-a-runtime-adapter",
          "how-to/run-each-job-in-a-container",
          "how-to/harden-a-child-process",
          "how-to/stream-progress-from-a-remote-job",
          "how-to/listen-to-remote-job-progress",
          "how-to/send-remote-jobs-over-a-websocket",
          "how-to/send-remote-jobs-over-sse",
          "how-to/send-remote-jobs-over-tcp",
          "how-to/let-executors-dial-in-to-a-worker",
          "how-to/send-remote-jobs-through-a-gateway",
          "how-to/run-a-remote-executor-behind-a-gateway",
          "how-to/secure-a-remote-executor",
          "how-to/rotate-a-remote-executor-secret",
          "how-to/drain-a-remote-executor",
          "how-to/summon-workers-on-this-machine",
          "how-to/share-a-summon-budget",
          "how-to/run-a-script-on-another-server",
          "how-to/write-a-compute-provider",
          "how-to/summon-workers-on-aws",
          "how-to/summon-workers-on-fly-io",
          "how-to/summon-workers-on-google-cloud",
          "how-to/summon-workers-on-azure",
          "how-to/summon-workers-on-render",
          "how-to/summon-workers-over-ssh",
        ],
      },
      {
        title: "Move from another library",
        pages: [
          "how-to/move-from-bullmq",
          "how-to/move-from-node-cron",
          "how-to/move-from-agenda",
          "how-to/move-from-pg-boss",
          "how-to/move-from-bree",
          "how-to/move-from-bee-queue",
          "how-to/move-from-graphile-worker",
          "how-to/move-from-node-resque",
          "how-to/move-from-set-interval",
        ],
      },
      {
        title: "Deploy and scale",
        pages: [
          "how-to/run-workers-in-docker",
          "how-to/run-workers-on-kubernetes",
          "how-to/autoscale-workers-with-keda",
          "how-to/autoscale-workers-on-gke",
          "how-to/scale-on-azure-container-apps",
          "how-to/scale-cloud-run-worker-pools",
          "how-to/run-workers-with-systemd",
          "how-to/run-workers-on-fly-io",
          "how-to/run-workers-on-aws-lambda",
          "how-to/shut-down-workers-gracefully",
        ],
      },
      {
        title: "Test",
        pages: [
          "how-to/test-background-jobs",
          "how-to/test-jobs-across-processes",
          "how-to/test-a-remote-executor",
        ],
      },
      { title: "When it goes wrong", pages: ["mistakes"] },
      {
        title: "Reference",
        pages: [
          "reference/install",
          "reference/queues",
          "reference/workers",
          "reference/registry",
          "reference/schedules",
          "reference/flows",
          "reference/reading",
          "reference/targets",
          "reference/summon",
          "reference/summon-policy",
          "reference/scaling",
          "reference/runner",
          "reference/events",
          "reference/management-api",
          "reference/management-routes",
          "reference/drivers",
          "reference/examples",
        ],
      },
    ],
  },
  {
    slug: "common",
    package: "@bunnery/common",
    job: "Answer requests, the Express way",
    about:
      "Guides to @bunnery/common, which gives Bun's own server Express-style routes, middleware, req and res, with uploads, WebSockets and validation.",
    area: "requests",
    gives: [
      "Express 5 routes and middleware on Bun.serve",
      "Typed params, query, body and headers",
      "Uploads, WebSockets, server-sent events and OpenAPI",
    ],
    menu: [
      { title: "Start here", pages: ["quick-start", "ai-agents"] },
      {
        title: "One idea at a time",
        pages: [
          "routing",
          "middleware",
          "sub-routers",
          "subdomains",
          "requests",
          "responses",
          "response-checks",
          "cookies",
          "http-headers-for-caching",
          "views",
          "errors",
          "validation",
          "validation-libraries",
          "typed-routes",
          "uploads",
          "websockets",
          "channels",
          "live-updates",
          "streaming",
          "behind-a-proxy",
          "client-certificates",
          "rate-limits",
          "logging",
          "api-docs",
          "asyncapi",
          "fast-under-aot",
        ],
      },
      {
        title: "Coming from elsewhere",
        pages: [
          "compared",
          "how-to/move-from-express",
          "how-to/move-from-multer",
          "how-to/move-from-express-rate-limit",
        ],
      },
      {
        title: "How to: routes and answers",
        pages: [
          "how-to/version-an-api",
          "how-to/set-several-headers",
          "how-to/build-urls-from-route-names",
          "how-to/use-the-query-method",
          "how-to/serve-swagger-ui",
          "how-to/describe-errors-and-tags",
          "how-to/custom-404-page",
          "how-to/log-with-pino",
          "how-to/mount-a-fetch-handler",
          "how-to/enable-cors",
          "how-to/compress-responses",
          "how-to/return-values",
          "how-to/declare-response-statuses",
          "how-to/answer-json-or-csv",
          "how-to/retry-with-backoff",
          "how-to/test-without-a-server",
        ],
      },
      {
        title: "How to: webhooks, certificates and limits",
        pages: [
          "how-to/verify-a-webhook-signature",
          "how-to/sign-outgoing-webhooks",
          "how-to/block-prototype-pollution",
          "how-to/limit-concurrent-work",
          "how-to/make-test-certificates",
          "how-to/rotate-tls-certificates",
          "how-to/certificates-behind-a-proxy",
          "how-to/rate-limit-each-route",
        ],
      },
      {
        title: "How to: validation",
        pages: [
          "how-to/validate-query-strings",
          "how-to/validate-with-valibot",
          "how-to/validate-with-arktype",
          "how-to/validate-with-class-validator",
        ],
      },
      {
        title: "How to: bodies, uploads and files",
        pages: [
          "how-to/raise-the-body-size-limit",
          "how-to/refuse-before-reading-the-body",
          "how-to/keep-bodies-out-of-logs",
          "how-to/accept-compressed-request-bodies",
          "how-to/send-a-file-download",
          "how-to/stream-video-with-range-requests",
          "how-to/upload-several-files",
          "how-to/limit-upload-size",
          "how-to/parse-xml",
          "how-to/upload-files-to-s3",
          "how-to/serve-static-files",
        ],
      },
      {
        title: "How to: real time",
        pages: [
          "how-to/resume-a-dropped-stream",
          "how-to/check-websocket-origin",
          "how-to/broadcast-across-servers",
        ],
      },
      {
        title: "Deploy",
        pages: [
          "how-to/add-a-health-check",
          "how-to/compile-to-one-file",
          "how-to/deploy-to-railway",
          "how-to/deploy-with-docker",
          "how-to/shut-down-gracefully",
          "how-to/reload-on-save",
        ],
      },
      { title: "When it goes wrong", pages: ["mistakes"] },
      {
        title: "Reference",
        pages: [
          "reference/install",
          "reference/router",
          "reference/adapter",
          "reference/request",
          "reference/response",
          "reference/validation",
          "reference/contracts",
          "reference/api-docs",
          "reference/http",
          "reference/throttling",
          "reference/uploads",
          "reference/websockets",
          "reference/mtls",
          "reference/utilities",
          "reference/examples",
        ],
      },
    ],
  },
  {
    slug: "auth",
    package: "@bunnery/auth",
    job: "Let people sign in",
    about:
      "Guides to @bunnery/auth, which runs better-auth on a Bun server: sign-up and sign-in, sessions on every route, roles and passwords hashed with Bun.password.",
    area: "door",
    gives: [
      "better-auth, mounted on your Bun app",
      "Sessions, roles and Bun.password hashing",
      "A typed client for its routes",
    ],
    menu: [
      { title: "Start here", pages: ["quick-start", "ai-agents"] },
      {
        title: "One idea at a time",
        pages: [
          "sessions",
          "protecting-routes",
          "roles",
          "passwords",
          "database",
          "typed-client",
        ],
      },
      {
        title: "With other packages",
        pages: ["nestjs", "idle-timeout"],
      },
      {
        title: "How to",
        pages: [
          "how-to/limit-sign-in-attempts",
          "how-to/share-rate-limits",
          "how-to/real-ip-behind-a-proxy",
          "how-to/admin-only-jobs",
          "how-to/test-signed-in-routes",
        ],
      },
      { title: "When it goes wrong", pages: ["mistakes"] },
      {
        title: "Reference",
        pages: [
          "reference/install",
          "reference/mounting",
          "reference/database",
          "reference/authorize",
          "reference/client",
          "reference/sign-in-pages",
          "reference/security",
          "reference/warnings",
        ],
      },
    ],
  },
  {
    slug: "cache",
    package: "@bunnery/cache",
    job: "Remember slow results",
    about:
      "Guides to @bunnery/cache, which remembers slow or costly answers for a Bun app in memory, a file, SQLite, Redis or SQL, so the next request gets them at once.",
    area: "work",
    gives: [
      "Memory, files, Redis and SQL behind one API",
      "Slow work runs once, however many visitors ask",
      "Tags, tiers and encryption",
    ],
    menu: [
      { title: "Start here", pages: ["quick-start", "ai-agents"] },
      {
        title: "One idea at a time",
        pages: [
          "get-and-set",
          "expiry",
          "stampedes",
          "tags",
          "storage",
          "http-caching",
          "idempotency",
          "tiers",
          "encryption",
        ],
      },
      {
        title: "How to",
        pages: [
          "how-to/cache-an-api-response",
          "how-to/keep-serving-when-a-service-is-down",
          "how-to/cache-database-queries-with-redis",
        ],
      },
      { title: "When it goes wrong", pages: ["mistakes"] },
      {
        title: "Reference",
        pages: [
          "reference/install",
          "reference/api",
          "reference/freshness",
          "reference/tags",
          "reference/values",
          "reference/encryption",
          "reference/failures",
          "reference/tiers",
          "reference/drivers",
          "reference/remote-drivers",
          "reference/custom-drivers",
          "reference/http",
          "reference/integrations",
        ],
      },
    ],
  },
  {
    slug: "nest",
    package: "@bunnery/nest",
    job: "Run a NestJS app on Bun",
    about:
      "Guides to @bunnery/nest, which runs a NestJS app on Bun's own server instead of Express, with uploads, WebSockets, validation, jobs, caching, security and sign-in.",
    area: "requests",
    gives: [
      "NestJS 11 and 12 on Bun's own server",
      "Controllers, pipes and guards as they are",
      "Modules for jobs, cache, security and sign-in",
    ],
    menu: [
      { title: "Start here", pages: ["quick-start", "ai-agents"] },
      {
        title: "One idea at a time",
        pages: [
          "adapter",
          "differences-from-express",
          "uploads",
          "websockets",
          "validation",
          "jobs",
          "cache",
          "security",
          "auth",
          "encryption",
          "client-certificates",
          "api-docs",
        ],
      },
      {
        title: "Move from another library",
        pages: [
          "how-to/move-from-express",
          "how-to/move-from-socket-io",
          "how-to/move-from-nestjs-throttler",
          "how-to/move-from-cache-manager",
          "how-to/move-uploads-from-multer",
          "how-to/upgrade-to-nestjs-12",
        ],
      },
      {
        title: "Requests and responses",
        pages: [
          "how-to/enable-cors",
          "how-to/limit-request-body-size",
          "how-to/raise-the-body-limit-for-one-route",
          "how-to/apply-middleware",
          "how-to/handle-errors",
          "how-to/set-a-request-timeout",
          "how-to/compress-responses",
          "how-to/send-a-file-download",
          "how-to/render-html-templates",
          "how-to/server-sent-events",
          "how-to/broadcast-server-sent-events",
          "how-to/log-every-request",
          "how-to/serve-static-files",
          "how-to/version-an-api",
        ],
      },
      {
        title: "Deploy",
        pages: [
          "how-to/client-ip-behind-a-proxy",
          "how-to/reload-on-save",
          "how-to/run-in-docker",
          "how-to/serve-over-https",
          "how-to/shut-down-gracefully",
        ],
      },
      {
        title: "Security and sign-in",
        pages: [
          "how-to/add-a-captcha",
          "how-to/add-security-headers",
          "how-to/add-sign-in-pages",
          "how-to/protect-forms-from-csrf",
          "how-to/require-a-role",
          "how-to/verify-a-webhook",
        ],
      },
      {
        title: "WebSockets",
        pages: [
          "how-to/authenticate-websockets",
          "how-to/send-to-websocket-rooms",
          "how-to/websocket-namespaces",
          "how-to/acknowledge-websocket-messages",
          "how-to/send-websocket-errors",
          "how-to/validate-websocket-messages",
          "how-to/encrypt-a-gateway",
        ],
      },
      {
        title: "Validation and typed clients",
        pages: [
          "how-to/typed-client-from-controllers",
          "how-to/typed-websocket-client",
          "how-to/asyncapi-for-gateways",
          "how-to/swagger-without-a-cdn",
          "how-to/validate-params-query-and-headers",
          "how-to/validate-responses",
          "how-to/validate-with-valibot-or-arktype",
        ],
      },
      {
        title: "With other packages",
        pages: ["how-to/add-a-jobs-dashboard", "how-to/translate-responses"],
      },
      {
        title: "Background jobs",
        pages: [
          "how-to/schedule-cron-jobs",
          "how-to/jobs-health-check",
          "how-to/add-a-jobs-admin-api",
          "how-to/react-to-job-events",
          "how-to/retry-failed-jobs",
          "how-to/run-jobs-in-another-thread",
          "how-to/validate-job-data",
          "how-to/guard-background-jobs",
          "how-to/run-job-handlers-elsewhere",
          "how-to/start-workers-on-demand",
          "how-to/type-your-jobs",
        ],
      },
      {
        title: "Test",
        pages: [
          "how-to/test-without-a-server",
          "how-to/test-background-jobs",
          "how-to/test-signed-in-routes",
          "how-to/test-websocket-gateways",
        ],
      },
      {
        title: "Cache and rate limits",
        pages: [
          "how-to/cache-get-responses",
          "how-to/cache-with-redis",
          "how-to/count-only-failed-requests",
          "how-to/safe-retries-with-idempotency-keys",
        ],
      },
      { title: "How to", pages: ["how-to/let-executors-dial-in"] },
      { title: "When it goes wrong", pages: ["mistakes"] },
      {
        title: "Reference",
        pages: [
          "reference/install",
          "reference/adapter",
          "reference/adapter-http",
          "reference/express-differences",
          "reference/uploads",
          "reference/websockets",
          "reference/validation",
          "reference/api-docs",
          "reference/jobs",
          "reference/jobs-api",
          "reference/cache",
          "reference/defence",
          "reference/encryption",
          "reference/mtls",
          "reference/i18n",
          "reference/exports",
        ],
      },
    ],
  },
  {
    slug: "ui",
    package: "@bunnery/ui",
    job: "Show it all on a dashboard",
    about:
      "Guides to @bunnery/ui, the ready-made dashboards for background jobs, request security and API documentation.",
    area: "callers",
    gives: [
      "Dashboards for jobs and security",
      "A viewer for OpenAPI and AsyncAPI documents",
      "Mounted inside your own app, light or dark",
    ],
    menu: [
      { title: "Start here", pages: ["quick-start", "ai-agents"] },
      {
        title: "One idea at a time",
        pages: ["docs-viewer", "themes-and-layout"],
      },
      {
        title: "How to",
        pages: [
          "how-to/send-visitors-to-sign-in",
          "how-to/add-sign-in-pages",
          "how-to/translate-a-dashboard",
          "how-to/add-your-own-sign-up-fields",
          "how-to/send-sign-in-emails",
          "how-to/brand-the-sign-in-pages",
          "how-to/sign-in-inside-your-react-app",
        ],
      },
      { title: "When it goes wrong", pages: ["mistakes"] },
      {
        title: "Reference",
        pages: [
          "reference/install",
          "reference/jobs",
          "reference/security",
          "reference/docs",
          "reference/auth",
          "reference/sign-in",
          "reference/look",
          "reference/mounting",
          "reference/idle-timeout",
          "reference/serving",
        ],
      },
    ],
  },
  {
    slug: "client",
    package: "@bunnery/client",
    job: "Talk to my app in the browser",
    about:
      "Guides to @bunnery/client, a typed client that calls your own Bun server from a browser page or a script.",
    area: "callers",
    gives: [
      "Route types from your OpenAPI document or your routes",
      "Runs in the browser and in Bun",
      "Server-sent events, channels, WebRTC and GraphQL",
    ],
    menu: [
      { title: "Start here", pages: ["quick-start", "ai-agents"] },
      {
        title: "One idea at a time",
        pages: [
          "generate",
          "results-and-errors",
          "validation",
          "query-layer",
          "react",
          "server-sent-events",
          "websocket-client",
          "graphql",
          "webrtc",
        ],
      },
      {
        title: "How to: calls and answers",
        pages: [
          "how-to/refresh-an-expired-token",
          "how-to/retry-failed-requests",
          "how-to/add-headers-to-every-call",
          "how-to/upload-a-file",
          "how-to/download-a-file",
          "how-to/read-an-ndjson-stream",
          "how-to/present-a-client-certificate",
          "how-to/test-with-the-client",
        ],
      },
      {
        title: "How to: typing the client",
        pages: [
          "how-to/generate-from-an-openapi-file",
          "how-to/regenerate-while-you-work",
          "how-to/type-a-client-without-codegen",
          "how-to/one-client-per-frontend",
          "how-to/bundle-arktype-schemas",
        ],
      },
      {
        title: "How to: data on the page",
        pages: [
          "how-to/optimistic-updates",
          "how-to/load-more-on-scroll",
          "how-to/render-on-the-server",
          "how-to/keep-data-across-reloads",
        ],
      },
      {
        title: "With other packages",
        pages: [
          "how-to/refetch-when-data-changes",
          "how-to/send-an-idempotency-key",
        ],
      },
      { title: "When it goes wrong", pages: ["mistakes"] },
      {
        title: "Reference",
        pages: [
          "reference/usage",
          "reference/generate",
          "reference/results",
          "reference/validation",
          "reference/query",
          "reference/react",
          "reference/bodies",
          "reference/sse",
          "reference/channels",
          "reference/graphql",
          "reference/webrtc",
          "reference/packaging",
        ],
      },
    ],
  },
  {
    slug: "sql",
    package: "@bunnery/sql",
    job: "Keep database tables up to date",
    about:
      "Guides to @bunnery/sql, which describes tables once and keeps them in step on SQLite, Postgres, MySQL and MariaDB.",
    area: "work",
    gives: [
      "One table definition for SQLite, Postgres, MySQL and MariaDB",
      "Schema sync for tables that already hold data",
      "Cursors for paging through long tables",
    ],
    menu: [
      { title: "Start here", pages: ["quick-start", "ai-agents"] },
      {
        title: "One idea at a time",
        pages: [
          "schema-sync",
          "migrations-or-sync",
          "dialects",
          "cursors",
          "connections",
        ],
      },
      {
        title: "How to",
        pages: [
          "how-to/upsert-a-row",
          "how-to/insert-many-rows",
          "how-to/store-json",
          "how-to/paginate-an-api",
          "how-to/sync-on-start",
          "how-to/add-a-unique-index",
          "how-to/quote-column-names",
          "how-to/change-a-column-type",
          "how-to/check-the-schema-in-ci",
          "how-to/use-a-postgres-schema",
          "how-to/sync-mongodb-indexes",
          "how-to/retry-deadlocks",
          "how-to/use-your-own-error-class",
        ],
      },
      {
        title: "With other packages",
        pages: ["how-to/share-a-database-between-packages"],
      },
      {
        title: "When it goes wrong",
        pages: [
          "mistakes",
          "how-to/fix-mysql-public-key-retrieval",
          "how-to/fix-mysql-collation",
        ],
      },
      {
        title: "Reference",
        pages: [
          "reference/install",
          "reference/dialects",
          "reference/schemas",
          "reference/cursors",
          "reference/connections",
          "reference/mongodb",
        ],
      },
    ],
  },
  {
    slug: "i18n",
    package: "@bunnery/i18n",
    job: "Answer in each reader's language",
    about:
      "Guides to @bunnery/i18n, which shows a Bun server's and a page's text in each reader's language, with checked translations and optional machine translation.",
    area: "requests",
    gives: [
      "Messages written once, in English, typed from it",
      "Each request in the language its browser asks for",
      "Missing translations filled by DeepL or a model, checked",
    ],
    menu: [
      { title: "Start here", pages: ["quick-start", "ai-agents"] },
      {
        title: "One idea at a time",
        pages: [
          "messages",
          "formatting",
          "choosing-a-language",
          "machine-translation",
        ],
      },
      {
        title: "How to",
        pages: [
          "how-to/load-translation-files",
          "how-to/load-translations-from-a-database",
          "how-to/reload-translations-from-a-service",
          "how-to/type-rich-text",
        ],
      },
      {
        title: "Machine translation",
        pages: ["how-to/translate-with-deepl", "how-to/translate-with-an-llm"],
      },
      { title: "In the browser", pages: ["how-to/translate-a-react-app"] },
      { title: "When it goes wrong", pages: ["mistakes"] },
      {
        title: "Reference",
        pages: [
          "reference/install",
          "reference/messages",
          "reference/loading",
          "reference/machine-translation",
          "reference/servers",
          "reference/react",
          "reference/tools",
        ],
      },
    ],
  },
  {
    slug: "encryption",
    package: "@bunnery/encryption",
    job: "Encrypt what the browser sends",
    about:
      "Guides to @bunnery/encryption, which encrypts a value in the browser with a public key, so only your Bun server can read it.",
    area: "door",
    gives: [
      "Values, requests and channels only your server can read",
      "Decryption and validation in one schema",
      "Keys you can replace without downtime",
    ],
    menu: [
      { title: "Start here", pages: ["quick-start", "ai-agents"] },
      {
        title: "One idea at a time",
        pages: [
          "post-quantum",
          "what-stays-readable",
          "decrypt-and-validate",
          "purpose-and-audience",
        ],
      },
      {
        title: "How to",
        pages: [
          "how-to/encrypt-a-whole-request",
          "how-to/encrypt-file-uploads",
          "how-to/encrypt-file-downloads",
          "how-to/stream-encrypted-replies",
          "how-to/stop-replayed-requests",
          "how-to/encrypt-behind-a-proxy",
          "how-to/roll-out-encryption",
          "how-to/encrypt-sign-in",
          "how-to/encrypt-a-channel",
          "how-to/reconnect-an-encrypted-channel",
          "how-to/order-the-middleware",
          "how-to/encrypt-the-consoles",
          "how-to/debug-encrypted-requests",
          "how-to/keep-a-value-encrypted",
          "how-to/generate-keys",
          "how-to/serve-the-public-key",
          "how-to/load-keys-from-a-secret-manager",
          "how-to/replace-a-key",
        ],
      },
      {
        title: "With other packages",
        pages: [
          "how-to/stop-a-double-payment",
          "how-to/encrypt-typed-client-calls",
        ],
      },
      { title: "Test", pages: ["how-to/test-encrypted-routes"] },
      {
        title: "When it goes wrong",
        pages: ["mistakes", "how-to/handle-encryption-errors"],
      },
      {
        title: "Reference",
        pages: [
          "reference/install",
          "reference/encrypting",
          "reference/decrypting",
          "reference/requests",
          "reference/channels",
          "reference/keys",
          "reference/errors",
          "reference/format",
        ],
      },
    ],
  },
  {
    slug: "signatures",
    package: "@bunnery/signatures",
    job: "Know who called, and that nothing changed",
    about:
      "Guides to @bunnery/signatures, which lets a caller sign each request with a private key, so your Bun server can check who sent it, that it arrived unchanged and that it is new.",
    area: "door",
    gives: [
      "Signed requests, checked on your server",
      "Tokens bound to a key with DPoP",
      "Clients that authenticate with a key, not a secret",
    ],
    menu: [
      { title: "Start here", pages: ["quick-start", "ai-agents"] },
      {
        title: "One idea at a time",
        pages: ["http-message-signatures", "dpop"],
      },
      {
        title: "How to",
        pages: [
          "how-to/sign-with-a-shared-secret",
          "how-to/verify-signed-webhooks",
          "how-to/send-signed-webhooks",
          "how-to/use-private-key-jwt",
          "how-to/stop-replayed-requests",
          "how-to/rotate-signing-keys",
          "how-to/add-a-content-digest",
          "how-to/require-more-signed-headers",
          "how-to/sign-requests-in-the-browser",
          "how-to/compute-a-jwk-thumbprint",
        ],
      },
      {
        title: "With other packages",
        pages: [
          "how-to/sign-client-requests",
          "how-to/retry-signed-webhooks-from-a-job-queue",
        ],
      },
      {
        title: "When it goes wrong",
        pages: ["mistakes", "how-to/debug-a-failing-signature"],
      },
      {
        title: "Reference",
        pages: [
          "reference/install",
          "reference/verifying",
          "reference/dpop-and-assertions",
          "reference/client",
          "reference/building-blocks",
          "reference/exports",
        ],
      },
    ],
  },
  {
    slug: "contract",
    package: "@bunnery/contract",
    job: "Check every message it gets",
    about:
      "Guides to @bunnery/contract, which checks the messages a Bun program or a browser sends and receives against rules written once.",
    area: "callers",
    gives: [
      "Checks messages in both directions",
      "One set of rules for browser and server",
      "Any Standard Schema library",
    ],
    menu: [
      { title: "Start here", pages: ["quick-start", "ai-agents"] },
      {
        title: "One idea at a time",
        pages: ["policies", "share-with-the-server", "channel-contracts"],
      },
      {
        title: "How to",
        pages: [
          "how-to/check-messages-on-any-transport",
          "how-to/check-worker-messages",
          "how-to/check-a-file-of-messages",
          "how-to/hide-values-in-errors",
          "how-to/send-failures-to-telemetry",
          "how-to/combine-contracts",
          "how-to/use-valibot",
          "how-to/use-arktype",
          "how-to/use-yup",
        ],
      },
      {
        title: "With other packages",
        pages: ["how-to/check-job-data"],
      },
      { title: "When it goes wrong", pages: ["mistakes"] },
      {
        title: "Reference",
        pages: [
          "reference/install",
          "reference/guard-options",
          "reference/exports",
        ],
      },
    ],
  },
];

/** The package's folder, from the repository's root: `packages/<slug>`. */
export const packageFolder = (section: Section): string =>
  `packages/${section.slug}`;

/** Each package's npm name, read once from its manifest. */
const names = new Map<string, string>();

/** The package's npm name (`@bunnery/jobs`), read from its manifest. */
export function packageName(section: Section): string {
  let name = names.get(section.slug);
  if (name === undefined) {
    const manifest = JSON.parse(
      readFileSync(
        join(
          import.meta.dir,
          "..",
          "..",
          packageFolder(section),
          "package.json",
        ),
        "utf8",
      ),
    ) as { name: string };
    name = manifest.name;
    names.set(section.slug, name);
  }
  return name;
}
