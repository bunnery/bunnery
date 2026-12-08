/**
 * `sessionStepUp` against better-auth's admin plugin impersonation
 * (kingsloob1/bun-node#929): `/admin/impersonate-user` makes a fresh session
 * that belongs to the impersonated user, with `impersonatedBy` set to the
 * admin. By default it must not count as the operator's step-up, while the
 * admin's own fresh sign-in still does; `allowImpersonation: true` lets it
 * pass by `maxAge` like any other.
 */
import { describe, expect, it } from "bun:test";
import { BunHttpAdapter, ConfigError } from "@kingsleyweb/bun-common";
import { admin } from "better-auth/plugins";
import { mountAuth } from "../../lib";
import { sessionStepUp } from "../../lib/security";
import { jsonPost } from "../helpers";
import { ageSessions, makeAuthWithDb, signUp } from "./fixtures";

/** The last value a response set for each cookie, as a browser keeps it (impersonation clears the session cookie, then sets it again). */
function browserCookies(response: Response): string {
  const jar = new Map<string, string>();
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

/** better-auth with the admin plugin, an operator and an admin, and a route answering `verify` for an operator id. */
async function host(options: { allowImpersonation?: boolean } = {}) {
  const { auth, db } = makeAuthWithDb({ plugins: [admin()] });
  const app = new BunHttpAdapter(0, { logger: () => {} });
  const stepUp = sessionStepUp(auth, {
    maxAge: "10m",
    challenge: () => "/sign-in?step-up=1",
    ...options,
  });
  app.get("/verify/:id", async (req, res) => {
    const sessionId =
      typeof req.query.sessionId === "string" ? req.query.sessionId : undefined;
    res.json({
      verified: await stepUp.verify(req, {
        id: req.params.id,
        ...(sessionId === undefined ? {} : { sessionId }),
      }),
    });
  });
  mountAuth(app, auth, { warn: false });
  const operator = await signUp(app, "Operator");
  const boss = await signUp(app, "Admin");
  const row = db.user?.find((user) => user.id === boss.id);
  if (row === undefined) throw new Error("the admin's user row is missing");
  row.role = "admin";
  /** `verify` for `id` on a request carrying `cookie`. */
  const verify = async (id: string, cookie: string, sessionId?: string) => {
    const query =
      sessionId === undefined
        ? ""
        : `?sessionId=${encodeURIComponent(sessionId)}`;
    const response = await app.fetch(`/verify/${id}${query}`, {
      headers: { cookie },
    });
    return ((await response.json()) as { verified: boolean }).verified;
  };
  /** The operator's own sign-in aged past `maxAge`, then the admin impersonating them: the impersonation session's cookie and id. */
  const impersonate = async () => {
    ageSessions(db, 10 * 60_000 + 5_000);
    const response = await app.fetch(
      "/api/auth/admin/impersonate-user",
      jsonPost({ userId: operator.id }, { cookie: boss.cookie }),
    );
    expect(response.status).toBe(200);
    const { session } = (await response.json()) as {
      session: { id: string; userId: string; impersonatedBy: string };
    };
    expect(session.userId).toBe(operator.id);
    expect(session.impersonatedBy).toBe(boss.id);
    return { cookie: browserCookies(response), id: session.id };
  };
  return { app, db, operator, boss, verify, impersonate };
}

describe("sessionStepUp and admin impersonation", () => {
  it("fails a fresh impersonation session of the operator's, by its user or its session id", async () => {
    const { app, db, operator, boss, verify } = await host();
    // The operator's own sign-in is older than maxAge.
    ageSessions(db, 10 * 60_000 + 5_000);
    expect(await verify(operator.id, operator.cookie)).toBe(false);

    const response = await app.fetch(
      "/api/auth/admin/impersonate-user",
      jsonPost({ userId: operator.id }, { cookie: boss.cookie }),
    );
    expect(response.status).toBe(200);
    const { session } = (await response.json()) as {
      session: { id: string; userId: string; impersonatedBy: string };
    };
    // What would otherwise pass: the operator's session, made just now.
    expect(session.userId).toBe(operator.id);
    expect(session.impersonatedBy).toBe(boss.id);
    const stored = db.session?.find((row) => row.id === session.id);
    expect(Date.now() - (stored?.createdAt as Date).getTime()).toBeLessThan(
      60_000,
    );

    const cookie = browserCookies(response);
    expect(await verify(operator.id, cookie)).toBe(false);
    expect(await verify(operator.id, cookie, session.id)).toBe(false);
  }, 30_000);

  it("allowImpersonation: true lets the impersonation session pass by maxAge, while the operator's aged session still fails", async () => {
    const { operator, verify, impersonate } = await host({
      allowImpersonation: true,
    });
    const session = await impersonate();
    expect(await verify(operator.id, operator.cookie)).toBe(false);
    expect(await verify(operator.id, session.cookie)).toBe(true);
    expect(await verify(operator.id, session.cookie, session.id)).toBe(true);
  }, 30_000);

  it("allowImpersonation: false is the default's refusal", async () => {
    const { operator, verify, impersonate } = await host({
      allowImpersonation: false,
    });
    const session = await impersonate();
    expect(await verify(operator.id, session.cookie)).toBe(false);
  }, 30_000);

  it("refuses an allowImpersonation that is not a boolean", () => {
    const { auth } = makeAuthWithDb({ plugins: [admin()] });
    expect(() =>
      sessionStepUp(auth, {
        maxAge: "10m",
        challenge: () => "/",
        allowImpersonation: "yes" as never,
      }),
    ).toThrow(ConfigError);
  });

  it("control: the same admin's own fresh session passes, and so does the operator's fresh sign-in", async () => {
    const { operator, boss, verify } = await host();
    expect(await verify(boss.id, boss.cookie)).toBe(true);
    expect(await verify(operator.id, operator.cookie)).toBe(true);
  }, 30_000);
});
