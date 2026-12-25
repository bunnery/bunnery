/**
 * Operators by name (`<OperatorName>`): the signed-in operator from
 * `/operators/me`, anyone else from `POST /operators/lookup`, every id on
 * screen in one request, when the API names operators and the operator
 * holds `operators:read`; otherwise, and while it runs, the id. Over the
 * real app and a fake API.
 */
import type { MockCall, MockHandler, MockReply } from "./mockApi";
import { describe, expect, it } from "bun:test";
import { act, LOADED, page, setupDom, waitFor } from "./dom";
import { allPermissions, defaultRoutes, problem } from "./mockApi";
import { renderApp } from "./renderApp";

setupDom();

/** The names the fake API knows. */
const NAMES = { alice: "Alice Adams", bob: "Bob Okafor", xavier: "Xavier" };

/** An audit entry as the API returns it, by `actor` of `kind`. */
function entry(n: number, actor: string, kind = "operator") {
  return {
    n,
    at: 1_700_000_000_000 + n,
    hash: `h${n}`,
    prevHash: `h${n - 1}`,
    actor,
    action: "service.put",
    scope: "global",
    phase: "event",
    entry: { actor: { id: actor, kind } },
  };
}

/** The audit list over `items`, with `routes` over the defaults. */
function audit(
  items: unknown[],
  routes: Record<string, MockHandler | MockReply> = {},
) {
  return renderApp({
    path: "/audit?scope=global",
    routes: {
      "GET /audit": { body: { items } },
      ...routes,
    },
  });
}

/** The lookups the app made. */
const lookups = (calls: readonly MockCall[]) =>
  calls.filter(
    (call) => call.method === "POST" && call.path === "/operators/lookup",
  );

/** The audit list's actor cells' text. */
async function actors(): Promise<string[]> {
  await page().findAllByTestId("audit-row", {}, LOADED);
  return page()
    .getAllByTestId("audit-actor")
    .map((cell) => cell.textContent ?? "");
}

const ROWS = [
  entry(5, "alice"),
  entry(4, "bob"),
  entry(3, "alice"),
  entry(2, "op"),
  entry(1, "system", "system"),
];

describe("operators by name", () => {
  it("names everyone on the list in one lookup: not the caller (from /operators/me), not system", async () => {
    const { api } = audit(ROWS, defaultRoutes({ operatorNames: NAMES }));
    await waitFor(
      async () =>
        expect(await actors()).toEqual([
          "Alice Adams",
          "Bob Okafor",
          "Alice Adams",
          "Operator",
          "system",
        ]),
      LOADED,
    );
    const asked = lookups(api.calls);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.body).toEqual({ ids: ["alice", "bob"], scope: "global" });
    // The id stays on hover.
    expect(
      page()
        .getAllByTestId("audit-actor")[0]
        ?.firstElementChild?.getAttribute("title"),
    ).toBe("alice");
  });

  it("shows ids, and asks nothing, when the API names no one but the caller", async () => {
    const { api } = audit(ROWS);
    expect(await actors()).toEqual([
      "alice",
      "bob",
      "alice",
      "Operator",
      "system",
    ]);
    await act(async () => await Bun.sleep(20));
    expect(lookups(api.calls)).toHaveLength(0);
  });

  it("shows ids, and asks nothing, without operators:read on the scope", async () => {
    const { api } = audit(
      ROWS,
      defaultRoutes({
        operatorNames: NAMES,
        permissions: {
          global: { ...allPermissions(true), "operators:read": false },
        },
      }),
    );
    expect((await actors())[0]).toBe("alice");
    await act(async () => await Bun.sleep(20));
    expect(lookups(api.calls)).toHaveLength(0);
  });

  it("shows ids when the lookup fails", async () => {
    const { api } = audit(ROWS, {
      ...defaultRoutes({ operatorNames: NAMES }),
      "POST /operators/lookup": problem(403, "forbidden"),
    });
    await waitFor(() => expect(lookups(api.calls)).toHaveLength(1));
    await act(async () => await Bun.sleep(20));
    expect(await actors()).toEqual([
      "alice",
      "bob",
      "alice",
      "Operator",
      "system",
    ]);
  });

  it("names an approval's author and the real actor recorded without a name, in the same lookup", async () => {
    const { api } = renderApp({
      path: "/approvals",
      routes: {
        ...defaultRoutes({ operatorNames: NAMES }),
        "GET /approvals": {
          body: {
            items: [
              {
                id: "ap1",
                action: "policy.publish",
                scope: "global",
                status: "pending",
                author: "bob",
                authorRealActor: { id: "xavier" },
                createdAt: 1_000,
                expiresAt: 90_000_000,
                decidedBy: null,
                decidedByRealActor: null,
                decidedAt: null,
                reason: null,
                dangerous: [],
                summary: {},
                revision: 1,
              },
            ],
          },
        },
      },
    });
    await page().findAllByTestId("approval-row", {}, LOADED);
    await waitFor(
      () =>
        expect(page().getByTestId("approval-author").textContent).toBe(
          "Bob Okafor (by Xavier)",
        ),
      LOADED,
    );
    expect(lookups(api.calls)).toHaveLength(1);
    expect(
      (lookups(api.calls)[0]?.body as { ids: string[] }).ids.sort(),
    ).toEqual(["bob", "xavier"]);
  });

  it("asks again after the session's queries are reset", async () => {
    const names: Record<string, string> = { ...NAMES };
    const { api, queryClient } = audit([entry(1, "bob")], {
      ...defaultRoutes({ operatorNames: names }),
    });
    await waitFor(
      async () => expect(await actors()).toEqual(["Bob Okafor"]),
      LOADED,
    );
    names.bob = "Robert Okafor";
    api.route(defaultRoutes({ operatorNames: names }));
    api.route({ "GET /audit": { body: { items: [entry(1, "bob")] } } });
    await act(async () => await queryClient.resetQueries());
    await waitFor(
      async () => expect(await actors()).toEqual(["Robert Okafor"]),
      LOADED,
    );
    expect(lookups(api.calls)).toHaveLength(2);
  });
});
