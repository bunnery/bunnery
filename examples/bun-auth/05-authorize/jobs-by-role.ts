/**
 * bun-jobs' management API and bun-ui's jobs UI, authorized from the
 * better-auth session: by role (the admin plugin) and by organisation (the
 * organization plugin), through `./authorize`.
 *
 * ```bash
 * bun 05-authorize/jobs-by-role.ts
 * ```
 *
 * - `roleRules({ role: [actions] })` makes one rule per role; `"*"` grants
 *   every action. With `{ organization: { slug } }` the role is a member
 *   role in that organisation, not the user's own.
 * - `authorizeJobsApi(auth, rules)` answers `401` without a session and `403`
 *   when no rule grants the request's action (`queues.list`,
 *   `workers.list`, …). `authorizeUi(auth, rules)` lets the UI's page through
 *   for any user some rule names; the API guards the data.
 */
import type { JobsApiAction } from "@kingsleyweb/bun-jobs";
import {
  authorizeJobsApi,
  authorizeUi,
  roleRules,
} from "@kingsleyweb/bun-auth/authorize";
import { BunHttpAdapter, noopLogger } from "@kingsleyweb/bun-common";
import { BunJobs, createJobsApi, MemoryDriver } from "@kingsleyweb/bun-jobs";
import { jobsUi } from "@kingsleyweb/bun-ui/jobs";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { admin, organization } from "better-auth/plugins";
import {
  cookieOf,
  jsonPost,
  ORIGIN,
  PASSWORD,
  sharedOptions,
} from "../shared/auth";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("./authorize: the jobs API and UI by role and organisation");

/** better-auth's memory database, edited directly to give users their roles. */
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
  ...sharedOptions(memoryAdapter(db)),
  plugins: [admin(), organization()],
});

/** Who may do what: admins everything, support two reads, acme's owners the queue list. */
const rules = [
  ...roleRules<JobsApiAction>({
    admin: ["*"],
    support: ["queues.list", "meta.read"],
  }),
  ...roleRules<JobsApiAction>(
    { owner: ["queues.list"] },
    { organization: { slug: "acme" } },
  ),
];

const jobs = new BunJobs({
  namespace: "example-authorize",
  driver: new MemoryDriver(),
  logger: noopLogger,
});
const api = createJobsApi({
  jobs,
  basePath: "/jobs-api",
  authorize: authorizeJobsApi(auth, rules),
  logger: noopLogger,
});
const ui = jobsUi({
  api,
  basePath: "/jobs",
  authorize: authorizeUi(auth, rules),
  logger: noopLogger,
});
const app = new BunHttpAdapter(0, { logger: noopLogger });
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);

/** Signs `name` up and answers their id and cookie. */
async function signUp(name: string): Promise<{ id: string; cookie: string }> {
  const response = await auth.handler(
    new Request(
      `${ORIGIN}/api/auth/sign-up/email`,
      jsonPost({ email: `${name}@example.test`, password: PASSWORD, name }),
    ),
  );
  const body = (await response.json()) as { user: { id: string } };
  return { id: body.user.id, cookie: cookieOf(response) };
}

/** The status of a GET, as the user with `cookie` (or nobody). */
async function statusOf(path: string, cookie?: string): Promise<number> {
  const response = await app.fetch(`${ORIGIN}${path}`, {
    headers: cookie === undefined ? {} : { cookie },
  });
  await response.arrayBuffer();
  return response.status;
}

try {
  /* ------------------------------------------------------------------ */
  step(
    "five users: an admin, support, a plain user, acme's owner and a member",
  );
  const users = {
    admin: await signUp("admin"),
    support: await signUp("support"),
    plain: await signUp("plain"),
    owner: await signUp("owner"),
    member: await signUp("member"),
  };
  for (const [name, role] of [
    ["admin", "admin"],
    ["support", "support"],
  ] as const) {
    db.user.find((row) => row.id === users[name].id)!.role = role;
  }
  const acme = await auth.api.createOrganization({
    body: { name: "Acme", slug: "acme" },
    headers: new Headers({ cookie: users.owner.cookie }),
  });
  await auth.api.addMember({
    body: { userId: users.member.id, role: "member", organizationId: acme.id },
  });

  // One job, so the `mail` queue exists.
  await jobs.queue<{ to: string }>("mail").add("welcome", { to: "ann" });

  /* ------------------------------------------------------------------ */
  step("the API: by role");
  const queues = "/jobs-api/queues";
  const workers = "/jobs-api/queues/mail/workers";
  const table = {
    nobody: await statusOf(queues),
    admin: await statusOf(queues, users.admin.cookie),
    support: await statusOf(queues, users.support.cookie),
    plain: await statusOf(queues, users.plain.cookie),
  };
  show(`GET ${queues}`, table);
  checkEqual("nobody: 401", table.nobody, 401);
  checkEqual("admin: 200", table.admin, 200);
  checkEqual("support: 200", table.support, 200);
  checkEqual("a plain user: 403", table.plain, 403);

  const listWorkers = {
    admin: await statusOf(workers, users.admin.cookie),
    support: await statusOf(workers, users.support.cookie),
  };
  show(`GET ${workers} (workers.list)`, listWorkers);
  checkEqual("admin may list workers", listWorkers.admin, 200);
  checkEqual(
    "support's grant stops at what it lists: 403",
    listWorkers.support,
    403,
  );

  /* ------------------------------------------------------------------ */
  step("the API: by organisation and member role");
  const byOrg = {
    owner: await statusOf(queues, users.owner.cookie),
    member: await statusOf(queues, users.member.cookie),
  };
  show(`GET ${queues}`, byOrg);
  checkEqual("acme's owner: 200", byOrg.owner, 200);
  checkEqual("a plain member of acme: 403", byOrg.member, 403);

  /* ------------------------------------------------------------------ */
  step("the UI's page: any user a rule names");
  const page = {
    nobody: await statusOf("/jobs"),
    support: await statusOf("/jobs", users.support.cookie),
    owner: await statusOf("/jobs", users.owner.cookie),
    plain: await statusOf("/jobs", users.plain.cookie),
  };
  show("GET /jobs", page);
  checkEqual("nobody: 401", page.nobody, 401);
  checkEqual("support: 200", page.support, 200);
  checkEqual("acme's owner: 200", page.owner, 200);
  checkEqual("a plain user: 403", page.plain, 403);
} finally {
  await api.close();
  await jobs.close();
}

summary();
