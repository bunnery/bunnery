/**
 * `authOperatorNames` and `authorizeSecurityApi`'s `operatorNames`:
 * @bunnery/security's `operatorNames` from better-auth's users, in one
 * query per lookup, over a real `betterAuth()` and a real
 * `createSecurityApi`.
 */
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { mountAuth } from "../../lib";
import { authorizeSecurityApi } from "../../lib/authorize/security";
import { authOperator, authOperatorNames } from "../../lib/security";
import { ORIGIN } from "../helpers";
import { makeAuthWithDb, signUp } from "./fixtures";

/** better-auth's adapter, with its `findMany` calls counted. */
async function counted(auth: ReturnType<typeof makeAuthWithDb>["auth"]) {
  const context = (await auth.$context) as unknown as {
    adapter: { findMany: (query: unknown) => Promise<unknown[]> };
  };
  const queries: unknown[] = [];
  const original = context.adapter.findMany.bind(context.adapter);
  context.adapter.findMany = async (query) => {
    queries.push(query);
    return await original(query);
  };
  return {
    queries,
    /** Looks each user up by id instead, as a lookup that is not batched would. */
    unbatch: () => {
      context.adapter.findMany = async (query) => {
        const { where } = query as {
          where: { field: string; value: string[] }[];
        };
        const rows: unknown[] = [];
        for (const id of where[0].value) {
          queries.push(query);
          rows.push(
            ...(await original({
              model: "user",
              where: [{ field: "id", value: id }],
            })),
          );
        }
        return rows;
      };
    },
  };
}

/** Three users: Ada and Bob by name, Cy with no name (shown by e-mail). */
async function users() {
  const { auth, db } = makeAuthWithDb();
  const app = new BunHttpAdapter(0, { logger: () => {} });
  mountAuth(app, auth, { warn: false });
  const ada = await signUp(app, "Ada Lovelace");
  const bob = await signUp(app, "Bob");
  const cy = await signUp(app, "Cy");
  const row = db.user.find((user) => user.id === cy.id)!;
  row.name = "";
  return { auth, app, ada, bob, cy };
}

describe("authOperatorNames", () => {
  it("names users in one query: their name, else their e-mail address; an unknown id left out", async () => {
    const { auth, ada, bob, cy } = await users();
    const spy = await counted(auth);
    const names = authOperatorNames(auth);
    expect(await names([ada.id, bob.id, cy.id, "no-such-user"])).toEqual({
      [ada.id]: "Ada Lovelace",
      [bob.id]: "Bob",
      [cy.id]: cy.email,
    });
    expect(spy.queries).toHaveLength(1);
    expect(spy.queries[0]).toMatchObject({
      model: "user",
      where: [{ field: "id", operator: "in" }],
    });
  });

  it("negative control: a lookup by id, one user at a time, is not one query", async () => {
    const { auth, ada, bob } = await users();
    const spy = await counted(auth);
    spy.unbatch();
    await authOperatorNames(auth)([ada.id, bob.id]);
    expect(spy.queries).not.toHaveLength(1);
  });

  it("asks nothing for no ids", async () => {
    const { auth } = await users();
    const spy = await counted(auth);
    expect(await authOperatorNames(auth)([])).toEqual({});
    expect(spy.queries).toHaveLength(0);
  });

  it("names by the name option, as authOperator does; an empty name is left out", async () => {
    const { auth, ada, cy } = await users();
    const names = authOperatorNames(auth, {
      name: (user) => (user.name === "" ? undefined : user.name.toUpperCase()),
    });
    expect(await names([ada.id, cy.id])).toEqual({ [ada.id]: "ADA LOVELACE" });
    expect(() => authOperatorNames(auth, { name: "name" as never })).toThrow(
      "authOperatorNames(): name must be a function of the session's user",
    );
  });

  it("names another operator on a real control plane", async () => {
    const { auth, app, ada, bob } = await users();
    const api = createSecurityApi({
      store: memoryStore(),
      authenticate: authOperator(auth),
      operatorNames: authOperatorNames(auth),
      owners: [ada.id],
      allowWithoutStepUp: true,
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
    const response = await app.fetch(`${api.basePath}/operators/lookup`, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        cookie: ada.cookie,
        "x-bun-security-csrf": "1",
        "content-type": "application/json",
      },
      body: JSON.stringify({ ids: [bob.id, ada.id] }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      operators: [
        { id: bob.id, name: "Bob" },
        { id: ada.id, name: "Ada Lovelace" },
      ],
    });
    api.close();
  });
});

describe("authorizeSecurityApi's operatorNames", () => {
  it("is spread with authenticate and authorize, naming users in one query", async () => {
    const { auth, bob, cy } = await users();
    const spy = await counted(auth);
    const security = authorizeSecurityApi(auth, [{ allow: ["*"] }]);
    expect(await security.operatorNames([bob.id, cy.id, "nobody"])).toEqual({
      [bob.id]: "Bob",
      [cy.id]: cy.email,
    });
    expect(spy.queries).toHaveLength(1);
  });
});
