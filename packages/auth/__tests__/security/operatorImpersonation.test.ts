/**
 * `authOperator`'s `realActor` (plan `docs/plans/bun-auth/
 * two-person-impersonation.md`, PR-T3) on better-auth's real admin plugin:
 * an impersonation session (`/admin/impersonate-user`) is the impersonated
 * user's, with `impersonatedBy` the admin; `authOperator` names the admin as
 * the operator's `realActor`, so @bunnery/security's two-person check refuses an
 * admin on both sides (forward, reverse, twice), while two real people pass.
 * `authorizeSecurityApi`'s `authenticate` records the same `realActor`, so
 * the same checks hold on that path. And the start-up warning for chained
 * impersonation.
 */
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "bun:test";
import { BunHttpAdapter, createTestLogger } from "@bunnery/common";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { admin } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements, adminAc } from "better-auth/plugins/admin/access";
import { mountAuth } from "../../lib";
import { authorizeSecurityApi, roleRules } from "../../lib/authorize";
import type { AuthOperatorOptions } from "../../lib/security";
import { authOperator } from "../../lib/security";
import { jsonPost, makePlainAuth, ORIGIN, warningsIn } from "../helpers";
import { makeAuthWithDb, signUp } from "./fixtures";

/** The two ways an app authenticates the security API from a better-auth session. */
type Via = "authOperator" | "authorizeSecurityApi";

/** The last value a response set for each cookie, as a browser keeps it, merged over `previous`. */
function browserCookies(response: Response, previous = ""): string {
  const jar = new Map<string, string>();
  for (const pair of previous.split("; ").filter((part) => part !== "")) {
    const at = pair.indexOf("=");
    jar.set(pair.slice(0, at), pair.slice(at + 1));
  }
  for (const header of response.headers.getSetCookie()) {
    const pair = header.split(";")[0] ?? "";
    const at = pair.indexOf("=");
    jar.set(pair.slice(0, at), pair.slice(at + 1));
  }
  return [...jar]
    .filter(([, value]) => value !== "")
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
}

/**
 * better-auth with the admin plugin; Ada and Bea (operators), Xavier (an
 * admin who can impersonate); a security API in two-person approvals mode
 * authenticated by `authOperator`, with all three owners, or by
 * `authorizeSecurityApi`'s rules granting every role everything, so a role
 * binding opens an approval.
 */
async function host(
  options: AuthOperatorOptions<ReturnType<typeof makeAuthWithDb>["auth"]> = {},
  via: Via = "authOperator",
) {
  const { auth, db } = makeAuthWithDb({ plugins: [admin()] });
  const app = new BunHttpAdapter(0, { logger: () => {} });
  mountAuth(app, auth, { warn: false });
  const ada = await signUp(app, "Ada");
  const bea = await signUp(app, "Bea");
  const xavier = await signUp(app, "Xavier");
  const row = db.user?.find((user) => user.id === xavier.id);
  if (row === undefined) throw new Error("the admin's user row is missing");
  row.role = "admin";
  const access =
    via === "authOperator"
      ? {
          authenticate: authOperator(auth, options),
          owners: [ada.id, bea.id, xavier.id],
        }
      : authorizeSecurityApi(auth, roleRules({ admin: ["*"], user: ["*"] }));
  const api = createSecurityApi({
    store: memoryStore(),
    ...access,
    approvals: "two-person",
    bans: { apiKeys: false, users: false },
    signing: { keyId: "k", sign: () => new Uint8Array(64) },
    audit: {
      signing: {
        keyId: "ak",
        privateKey: generateKeyPairSync("ed25519").privateKey,
      },
      allowNoExternalCheckpoints: true,
    },
    basePath: "/admin/security-api",
  });
  app.use(api.basePath, api.router);
  /** Calls the security API with `cookie`. */
  const call = async (
    method: string,
    path: string,
    cookie: string,
    body?: unknown,
  ): Promise<{ status: number; body: any }> => {
    const response = await app.fetch(`${api.basePath}${path}`, {
      method,
      headers: {
        origin: ORIGIN,
        "x-bun-security-csrf": "1",
        cookie,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: text === "" ? {} : JSON.parse(text),
    };
  };
  /** Xavier impersonating `userId`: the browser's cookies afterwards. */
  const impersonate = async (userId: string): Promise<string> => {
    const response = await app.fetch(
      "/api/auth/admin/impersonate-user",
      jsonPost({ userId }, { cookie: xavier.cookie }),
    );
    expect(response.status).toBe(200);
    return browserCookies(response, xavier.cookie);
  };
  /** Stops an impersonation: the browser's cookies afterwards (the admin's own session). */
  const stop = async (cookie: string): Promise<string> => {
    const response = await app.fetch(
      "/api/auth/admin/stop-impersonating",
      jsonPost({}, { cookie }),
    );
    expect(response.status).toBe(200);
    return browserCookies(response, cookie);
  };
  /** Proposes a role binding as the browser with `cookie`: the approval. */
  const propose = async (cookie: string): Promise<any> => {
    const opened = await call("POST", "/role-bindings", cookie, {
      operator: "someone",
      role: "viewer",
      scope: "global",
    });
    expect(opened.status).toBe(202);
    return opened.body;
  };
  /** Approves `id` as the browser with `cookie`. */
  const approve = async (id: string, cookie: string) =>
    await call("POST", `/approvals/${id}/approve`, cookie, { revision: 1 });
  return {
    auth,
    db,
    ada,
    bea,
    xavier,
    call,
    impersonate,
    stop,
    propose,
    approve,
  };
}

for (const via of ["authOperator", "authorizeSecurityApi"] as const)
  describe(`${via}'s realActor`, () => {
    it("names the impersonating admin (id and name) on an impersonation session, and nothing on an ordinary one", async () => {
      const { call, ada, xavier, impersonate, stop } = await host({}, via);
      const asAda = await impersonate(ada.id);
      expect((await call("GET", "/operators/me", asAda)).body).toMatchObject({
        id: ada.id,
        name: "Ada",
        realActor: { id: xavier.id, name: "Xavier" },
      });
      expect(
        (await call("GET", "/operators/me", ada.cookie)).body,
      ).toMatchObject({
        id: ada.id,
        realActor: null,
      });
      // stop-impersonating deletes that session: the admin is himself again.
      const back = await stop(asAda);
      expect((await call("GET", "/operators/me", back)).body).toMatchObject({
        id: xavier.id,
        realActor: null,
      });
    });

    it.if(via === "authOperator")(
      "names the admin with the name option",
      async () => {
        const named = await host({ name: (user) => `op:${user.email}` });
        const asAda = await named.impersonate(named.ada.id);
        expect(
          (await named.call("GET", "/operators/me", asAda)).body.realActor,
        ).toEqual({ id: named.xavier.id, name: `op:${named.xavier.email}` });
      },
    );

    it("leaves the name out when the admin's user is gone", async () => {
      const plain = await host({}, via);
      const asBea = await plain.impersonate(plain.bea.id);
      plain.db.user = plain.db.user?.filter(
        (user) => user.id !== plain.xavier.id,
      );
      expect(
        (await plain.call("GET", "/operators/me", asBea)).body.realActor,
      ).toEqual({ id: plain.xavier.id });
    });

    it("forward: Xavier proposes as himself and approves while impersonating Bea: refused", async () => {
      const { xavier, bea, impersonate, propose, approve } = await host(
        {},
        via,
      );
      const approval = await propose(xavier.cookie);
      const refused = await approve(approval.id, await impersonate(bea.id));
      expect([refused.status, refused.body.code]).toEqual([
        403,
        "self_approval",
      ]);
    });

    it("reverse: Xavier proposes while impersonating Ada, stops, and approves as himself: refused, from what the approval recorded", async () => {
      const { xavier, ada, impersonate, stop, propose, approve } = await host(
        {},
        via,
      );
      const asAda = await impersonate(ada.id);
      const approval = await propose(asAda);
      expect(approval).toMatchObject({
        author: ada.id,
        authorRealActor: { id: xavier.id, name: "Xavier" },
      });
      const refused = await approve(approval.id, await stop(asAda));
      expect([refused.status, refused.body.code]).toEqual([
        403,
        "self_approval",
      ]);
    });

    it("twice: Xavier impersonates Ada to propose and Bea to approve: refused", async () => {
      const { ada, bea, impersonate, propose, approve } = await host({}, via);
      const approval = await propose(await impersonate(ada.id));
      const refused = await approve(approval.id, await impersonate(bea.id));
      expect([refused.status, refused.body.code]).toEqual([
        403,
        "self_approval",
      ]);
    });

    it("the control: Ada proposes and Bea approves, each as themselves", async () => {
      const { ada, bea, propose, approve } = await host({}, via);
      const approval = await propose(ada.cookie);
      const approved = await approve(approval.id, bea.cookie);
      expect(approved.status).toBe(200);
      expect(approved.body.approval).toMatchObject({
        authorRealActor: null,
        decidedByRealActor: null,
      });
    });
  });

describe("what the warning is about (case 8)", () => {
  it("with allowImpersonatingAdmins, Xavier impersonates admin Yan, then Bea: Bea's operator names only Yan", async () => {
    const { auth, db } = makeAuthWithDb({
      plugins: [admin({ allowImpersonatingAdmins: true })],
    });
    const app = new BunHttpAdapter(0, { logger: () => {} });
    mountAuth(app, auth, { warn: false });
    const bea = await signUp(app, "Bea");
    const xavier = await signUp(app, "Xavier");
    const yan = await signUp(app, "Yan");
    for (const row of db.user ?? []) {
      if (row.id === xavier.id || row.id === yan.id) row.role = "admin";
    }
    const asYan = await app.fetch(
      "/api/auth/admin/impersonate-user",
      jsonPost({ userId: yan.id }, { cookie: xavier.cookie }),
    );
    expect(asYan.status).toBe(200);
    const yanCookie = browserCookies(asYan, xavier.cookie);
    const asBea = await app.fetch(
      "/api/auth/admin/impersonate-user",
      jsonPost({ userId: bea.id }, { cookie: yanCookie }),
    );
    expect(asBea.status).toBe(200);
    app.get("/op", async (req, res) => {
      res.json(await authOperator(auth)(req));
    });
    const operator = await app.fetch("/op", {
      headers: { cookie: browserCookies(asBea, yanCookie) },
    });
    expect(await operator.json()).toMatchObject({
      id: bea.id,
      realActor: { id: yan.id, name: "Yan" },
    });
  });
});

describe("the start-up warning for chained impersonation", () => {
  /** The warnings mounting an instance with these plugins logs. */
  function warningsFor(
    plugins: NonNullable<Parameters<typeof makePlainAuth>[0]>["plugins"],
  ) {
    const { logger, events } = createTestLogger();
    const app = new BunHttpAdapter(0, { logger });
    mountAuth(
      app,
      makePlainAuth({
        plugins,
        onAPIError: { throw: true },
        advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
      }),
    );
    return { warnings: warningsIn(events), events };
  }

  /** Roles where `admin` also grants impersonate-admins. */
  function rolesGranting() {
    const ac = createAccessControl(defaultStatements);
    return {
      ac,
      roles: {
        admin: ac.newRole({
          ...adminAc.statements,
          user: [...adminAc.statements.user, "impersonate-admins"],
        }),
        user: ac.newRole({ user: [] }),
      },
    };
  }

  it("is quiet with the admin plugin's defaults, and without the plugin (the controls)", () => {
    expect(warningsFor([admin()]).warnings).toEqual([]);
    expect(warningsFor([]).warnings).toEqual([]);
  });

  it("warns with allowImpersonatingAdmins: true, naming it", () => {
    const { warnings, events } = warningsFor([
      admin({ allowImpersonatingAdmins: true }),
    ]);
    expect(warnings).toEqual(["impersonation-chain"]);
    expect(events[0]?.message).toContain("allowImpersonatingAdmins: true");
    expect(events[0]?.message).toContain("realActor");
  });

  it("warns for a role granting impersonate-admins, naming the role", () => {
    const { warnings, events } = warningsFor([admin(rolesGranting())]);
    expect(warnings).toEqual(["impersonation-chain"]);
    expect(events[0]?.message).toContain(
      'the role "admin" grants impersonate-admins',
    );
  });

  it("warns for adminUserIds, which hold every permission", () => {
    expect(warningsFor([admin({ adminUserIds: ["u_root"] })]).warnings).toEqual(
      ["impersonation-chain"],
    );
  });
});
