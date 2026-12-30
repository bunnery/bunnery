/**
 * `./authorize` with a real better-auth (the admin and organization plugins)
 * and every consumer actually wired, on one @bunnery/common adapter: a real
 * `createJobsApi`, `createSecurityApi`, `jobsUi()`, `securityUi()` and
 * `docsUi()`, each answering 200, 401 or 403 from the session.
 *
 * The users:
 * - `admin`: better-auth role `admin`;
 * - `support`: role `support`;
 * - `plain`: role `user`, no organisation;
 * - `owner`: role `user`, owner of the organisation `acme`;
 * - `member`: role `user`, a plain member of `acme`.
 *
 * Negative controls: the member of `acme` without the member role a rule
 * names is refused where its owner is allowed; a signed-out session's cookie
 * is refused; an operator `authenticate` did not make is refused even with an
 * admin's id; an organisation's grant stops at the scopes it is mapped to.
 */
import type { BunRequest } from "@bunnery/common";
import type { JobsApiAction, JobsApiAuthorize } from "@bunnery/jobs";
import type { SecurityApiOptions } from "@bunnery/security/control";
import type { SecurityApiPermission } from "@bunnery/security/control/contract";
import type { DocsUiAuthorize } from "@bunnery/ui/docs";
import type { JobsUiAuthorize } from "@bunnery/ui/jobs";
import type { SecurityUiAuthorize } from "@bunnery/ui/security";
import type { AuthRule } from "../../lib/authorize";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter, BunRouter, noopLogger } from "@bunnery/common";
import { ConfigError } from "@bunnery/common/lib/errors";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { docsUi } from "@bunnery/ui/docs";
import { jobsUi } from "@bunnery/ui/jobs";
import { securityUi } from "@bunnery/ui/security";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { admin, organization } from "better-auth/plugins";
import {
  authorizeJobsApi,
  authorizeSecurityApi,
  authorizeUi,
  roleRules,
} from "../../lib/authorize";

const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";

/** The memory database better-auth's adapter writes, read and edited by the tests. */
const db: Record<string, Record<string, unknown>[]> = {
  user: [],
  session: [],
  account: [],
  verification: [],
  organization: [],
  member: [],
  invitation: [],
};

const auth = betterAuth({
  baseURL: BASE,
  secret: "bun-auth-authorize-tests-secret-0123456789",
  database: memoryAdapter(db),
  emailAndPassword: { enabled: true },
  plugins: [admin(), organization()],
  logger: { disabled: true },
});

/** A signed-up user: their id and session cookie. */
interface User {
  id: string;
  cookie: string;
}

/** Signs a user up and returns their id and cookie. */
async function signUp(name: string): Promise<User> {
  const response = await auth.handler(
    new Request(`${BASE}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { origin: BASE, "content-type": "application/json" },
      body: JSON.stringify({
        email: `${name}@example.com`,
        password: PASSWORD,
        name,
      }),
    }),
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { user: { id: string } };
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  return { id: body.user.id, cookie };
}

/** Sets a user's better-auth role (the admin plugin's `user.role`) in the database. */
function setRole(user: User, role: string): void {
  const row = db.user.find((candidate) => candidate.id === user.id);
  if (!row) {
    throw new Error("no such user");
  }
  row.role = role;
}

const users = {} as Record<
  "admin" | "support" | "plain" | "owner" | "member" | "signedOut",
  User
>;
let acme = "";

const jobsRules: AuthRule<JobsApiAction>[] = [
  ...roleRules<JobsApiAction>({
    admin: ["*"],
    support: ["queues.list", "meta.read"],
  }),
  ...roleRules<JobsApiAction>(
    { owner: ["queues.list"] },
    { organization: { slug: "acme" } },
  ),
];
const securityRules: AuthRule<SecurityApiPermission>[] = [
  ...roleRules<SecurityApiPermission>({ admin: ["*"] }),
  ...roleRules<SecurityApiPermission>(
    { owner: ["services:read"] },
    { organization: { slug: "acme" } },
  ),
];

const app = new BunHttpAdapter();
const closers: (() => unknown)[] = [];

beforeAll(async () => {
  for (const name of [
    "admin",
    "support",
    "plain",
    "owner",
    "member",
    "signedOut",
  ] as const) {
    users[name] = await signUp(`${name}-${crypto.randomUUID().slice(0, 6)}`);
  }
  setRole(users.admin, "admin");
  setRole(users.support, "support");
  const org = await auth.api.createOrganization({
    body: { name: "Acme", slug: "acme" },
    headers: new Headers({ cookie: users.owner.cookie }),
  });
  acme = org.id;
  await auth.api.addMember({
    body: { userId: users.member.id, role: "member", organizationId: acme },
  });
  await auth.api.signOut({
    headers: new Headers({ cookie: users.signedOut.cookie }),
  });

  const jobs = new BunJobs({
    namespace: `authorize-${crypto.randomUUID().slice(0, 8)}`,
    driver: new MemoryDriver(),
    logger: noopLogger,
  });
  const jobsApi = createJobsApi({
    jobs,
    basePath: "/jobs-api",
    mode: "jobs",
    authorize: authorizeJobsApi(auth, jobsRules),
    logger: noopLogger,
  });
  const securityApi = createSecurityApi({
    ...authorizeSecurityApi(auth, securityRules, {
      scopes: { acme: ["service:billing"] },
    }),
    store: memoryStore(),
    basePath: "/security-api",
    allowWithoutStepUp: true,
    signing: {
      keyId: "sk_t",
      privateKey: generateKeyPairSync("ed25519").privateKey,
    },
    audit: {
      signing: {
        keyId: "ak_t",
        privateKey: generateKeyPairSync("ed25519").privateKey,
      },
      allowNoExternalCheckpoints: true,
    },
    bans: { secret: "bun-auth-authorize-tests-fleet-secret-0123456789" },
    logger: noopLogger,
  });
  closers.push(
    () => jobs.close(),
    () => jobsApi.close(),
    () => {
      securityApi.live.close();
      securityApi.close();
    },
  );
  const jobsUiRouter = jobsUi({
    api: jobsApi,
    basePath: "/jobs",
    authorize: authorizeUi(auth, jobsRules),
    logger: noopLogger,
  });
  const securityUiRouter = securityUi({
    api: securityApi,
    basePath: "/security",
    authorize: authorizeUi(auth, securityRules),
    logger: noopLogger,
  });
  const docs = docsUi({
    document: () => ({
      openapi: "3.1.0",
      info: { title: "t", version: "1" },
      paths: {},
    }),
    basePath: "/docs",
    authorize: authorizeUi(auth, roleRules({ admin: ["*"] })),
    logger: noopLogger,
  });
  app.use(jobsApi.basePath, jobsApi.router);
  app.use(securityApi.basePath, securityApi.router);
  app.use(jobsUiRouter.basePath, jobsUiRouter.router);
  app.use(securityUiRouter.basePath, securityUiRouter.router);
  app.use(docs.basePath, docs.router);
  // Six sign-ups with better-auth's default scrypt hashing take seconds.
}, 60_000);

afterAll(async () => {
  for (const close of closers.reverse()) {
    await close();
  }
  await app.close();
});

/** The status of a GET as `user` (or nobody). */
async function statusOf(path: string, user?: User): Promise<number> {
  const response = await app.fetch(path, {
    headers: user ? { cookie: user.cookie } : {},
  });
  await response.arrayBuffer();
  return response.status;
}

describe("authorizeJobsApi, on a real createJobsApi", () => {
  test("by better-auth role: admin and support may list queues; plain may not", async () => {
    expect(await statusOf("/jobs-api/queues", users.admin)).toBe(200);
    expect(await statusOf("/jobs-api/queues", users.support)).toBe(200);
    expect(await statusOf("/jobs-api/queues", users.plain)).toBe(403);
  });

  test("by action: support's grant stops at the actions it lists", async () => {
    // `workers.list`, which support's rule does not list.
    expect(
      await statusOf("/jobs-api/queues/mail/workers", users.admin),
    ).not.toBe(403);
    expect(await statusOf("/jobs-api/queues/mail/workers", users.support)).toBe(
      403,
    );
  });

  test("by organisation and member role: acme's owner may; a plain member may not (negative control)", async () => {
    expect(await statusOf("/jobs-api/queues", users.owner)).toBe(200);
    expect(await statusOf("/jobs-api/queues", users.member)).toBe(403);
  });

  test("unauthenticated, and a signed-out session's cookie: 401", async () => {
    expect(await statusOf("/jobs-api/queues")).toBe(401);
    expect(await statusOf("/jobs-api/queues", users.signedOut)).toBe(401);
  });
});

describe("authorizeSecurityApi, on a real createSecurityApi", () => {
  test("by role: admin reads services; plain may not; nobody is 401", async () => {
    expect(await statusOf("/security-api/services", users.admin)).toBe(200);
    expect(await statusOf("/security-api/services", users.plain)).toBe(403);
    expect(await statusOf("/security-api/services")).toBe(401);
    expect(await statusOf("/security-api/services", users.signedOut)).toBe(401);
  });

  test("by organisation, on the scopes it is mapped to: acme's owner reads service:billing, not global or another service", async () => {
    // Allowed on service:billing, which does not exist: 404 after the check.
    expect(await statusOf("/security-api/services/billing", users.owner)).toBe(
      404,
    );
    expect(await statusOf("/security-api/services/payroll", users.owner)).toBe(
      403,
    );
    expect(await statusOf("/security-api/services", users.owner)).toBe(403);
    expect(await statusOf("/security-api/services/billing", users.member)).toBe(
      403,
    );
  });

  test("negative control: an operator its authenticate did not make is refused, an admin's id or not", async () => {
    const security = authorizeSecurityApi(auth, securityRules);
    expect(
      await security.authorize({ id: users.admin.id }, "services:read", {
        scope: "global",
      }),
    ).toBe(false);
    // The same check passes for the operator authenticate returns.
    const router = new BunRouter();
    router.get("/whoami", async (req: BunRequest, res) => {
      const operator = await security.authenticate(req);
      res.json({
        operator,
        allowed:
          operator !== null &&
          (await security.authorize(operator, "services:read", {
            scope: "global",
          })),
      });
    });
    const response = await router.fetch("/whoami", {
      headers: { cookie: users.admin.cookie },
    });
    const body = (await response.json()) as {
      operator: { id: string; name: string; sessionId: string };
      allowed: boolean;
    };
    expect(body.allowed).toBe(true);
    expect(body.operator.id).toBe(users.admin.id);
    expect(body.operator.sessionId).toBeString();
  });
});

// #1351: `fetch()` handed the caller's own `Request` leaves its headers
// alone and gives the handlers a copy, so the session is read from the
// headers as the handlers left them (`req.headersObj`): a cookie a
// middleware removed stays removed for better-auth. The control is the same
// request with the cookie kept.
describe("the session read from the headers as the handlers left them", () => {
  /** What authorizeUi decides for a request carrying `cookie`, after a middleware that removes it when `strip` is set. */
  async function decide(cookie: string, strip: boolean) {
    const authorize = authorizeUi(auth, roleRules({ admin: ["*"] }));
    const router = new BunRouter();
    router.use((req, _res, next) => {
      if (strip) req.removeHeader("cookie");
      next();
    });
    router.get("/page", async (req: BunRequest, res) => {
      const decision = await authorize(req, { path: "/page", asset: false });
      res.json({ allow: decision.allow });
    });
    const request = new Request(`${BASE}/page`, { headers: { cookie } });
    const body = (await (await router.fetch(request)).json()) as {
      allow: boolean;
    };
    // The caller's request keeps its cookie either way.
    expect(request.headers.get("cookie")).toBe(cookie);
    return body.allow;
  }

  test("a removed cookie is no session", async () => {
    expect(await decide(users.admin.cookie, true)).toBe(false);
  });

  test("control: the cookie kept is the admin's session", async () => {
    expect(await decide(users.admin.cookie, false)).toBe(true);
  });
});

describe("authorizeUi, on real jobsUi(), securityUi() and docsUi()", () => {
  test("refusals come before the page is built: 401 and 403", async () => {
    expect(await statusOf("/jobs")).toBe(401);
    expect(await statusOf("/jobs", users.plain)).toBe(403);
    expect(await statusOf("/jobs", users.member)).toBe(403);
    expect(await statusOf("/security", users.support)).toBe(403);
    expect(await statusOf("/docs", users.owner)).toBe(403);
    expect(await statusOf("/docs", users.signedOut)).toBe(401);
  });

  test("whoever a rule applies to loads the page", async () => {
    expect(await statusOf("/jobs", users.support)).toBe(200);
    expect(await statusOf("/jobs", users.owner)).toBe(200);
    expect(await statusOf("/security", users.admin)).toBe(200);
    expect(await statusOf("/security", users.owner)).toBe(200);
    expect(await statusOf("/docs", users.admin)).toBe(200);
  }, 60_000); // Each UI builds its bundle in memory on its first page: about 3 s.
});

describe("rules", () => {
  test("roleRules makes one rule per role, by better-auth role or by member role", () => {
    expect(roleRules({ admin: ["*"], support: ["jobs.read"] })).toEqual([
      { allow: ["*"], roles: ["admin"] },
      { allow: ["jobs.read"], roles: ["support"] },
    ]);
    expect(
      roleRules({ owner: ["*"] }, { organization: { slug: "acme" } }),
    ).toEqual([
      { allow: ["*"], organization: { slug: "acme", roles: ["owner"] } },
    ]);
  });

  test("roleRules refuses a permission that is not a name, naming the role", () => {
    const grants: Record<string, readonly string[]> = {
      support: ["jobs.read", 7 as never],
    };
    expect(() => roleRules(grants)).toThrow(
      'roleRules(): the permissions of the role "support" must be strings',
    );
    // Control: the same grant with names only passes.
    expect(roleRules({ support: ["jobs.read"] })).toHaveLength(1);
  });

  test("a rule allowing nothing, or an organisation without the plugin, is a ConfigError", () => {
    expect(() => authorizeJobsApi(auth, [{ allow: [] }])).toThrow(ConfigError);
    const bare = betterAuth({
      baseURL: BASE,
      secret: "bun-auth-authorize-tests-secret-0123456789",
      database: memoryAdapter({}),
      logger: { disabled: true },
    });
    expect(() =>
      authorizeUi(bare, [{ allow: ["*"], organization: { slug: "acme" } }]),
    ).toThrow(ConfigError);
    expect(() =>
      authorizeSecurityApi(auth, [{ allow: ["*"] }], {
        scopes: { acme: "global" as unknown as string[] },
      }),
    ).toThrow(ConfigError);
  });
});

// Compile-time: each helper is exactly the consumer's option type.
const typed = {
  jobsApi: authorizeJobsApi(auth, jobsRules) satisfies JobsApiAuthorize,
  jobsUi: authorizeUi(auth, jobsRules) satisfies JobsUiAuthorize,
  securityUi: authorizeUi(auth, jobsRules) satisfies SecurityUiAuthorize,
  docsUi: authorizeUi(auth, jobsRules) satisfies DocsUiAuthorize,
  securityApi: authorizeSecurityApi(auth, securityRules) satisfies Pick<
    SecurityApiOptions,
    "authenticate" | "authorize"
  >,
  // roleRules' wildcard-only grants join a typed rule list (no false
  // variance error on "*").
  mixed: [
    ...roleRules({ admin: ["*"] }),
    ...roleRules({ support: ["queues.read"] }),
  ] satisfies AuthRule<JobsApiAction>[],
  // Negative control: a jobs rule list is not a security one.
  // @ts-expect-error "queues.list" is not a SecurityApiPermission
  wrongRules: authorizeSecurityApi(auth, jobsRules),
};
void typed;
