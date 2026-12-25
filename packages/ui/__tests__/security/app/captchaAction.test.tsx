/**
 * The `captcha` action where the security UI shows ban and challenge: the
 * bans list and a manual ban's form (its pre-fill), the events' action
 * filter, the list entries' and request rules' actions, the analytics
 * grouping and the shown text (`CAPTCHA`). Each has its negative control:
 * the other actions keep their text, an unknown pre-filled action is a ban.
 */
import type { MockCall } from "./mockApi";
import { describe, expect, it } from "bun:test";
import { fireEvent, LOADED, page, setupDom } from "./dom";
import { renderApp } from "./renderApp";
import { actionText } from "../../../app/security/actionText";
import { actionGroup } from "../../../app/security/analytics/actions";
import { prefillOf } from "../../../app/security/screens/bans/banForm";
import { EVENT_ACTIONS } from "../../../app/security/screens/events/eventFilters";
import { LIST_ACTIONS } from "../../../app/security/screens/lists/entries";
import { RULE_ACTIONS } from "../../../app/security/screens/rules/ruleModel";

setupDom();

/** A ban as the API returns it. */
function ban(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    scope: "global",
    subject: { type: "ip", value: "198.51.100.7" },
    action: "ban",
    reason: "sign-in failures",
    source: "manual",
    createdAt: 1_000,
    expiresAt: 2_000_000_000_000,
    count: 1,
    liftedAt: null,
    active: true,
    revision: 1,
    ...over,
  };
}

describe("the captcha action's text and grouping", () => {
  it("is shown as CAPTCHA; every other action as it is", () => {
    expect(actionText("captcha")).toBe("CAPTCHA");
    for (const action of ["ban", "challenge", "block", "allow"]) {
      expect(actionText(action)).toBe(action);
    }
  });

  it("is offered beside challenge in the events, list and rule actions", () => {
    const at = (list: readonly string[]) => [
      list.indexOf("captcha"),
      list.indexOf("challenge"),
    ];
    expect(at(EVENT_ACTIONS)).toEqual([4, 5]);
    expect(at(LIST_ACTIONS)).toEqual([1, 2]);
    expect(RULE_ACTIONS).toContain("captcha");
  });

  it("is charted with the challenges, not the refusals", () => {
    expect(actionGroup("captcha")).toBe("challenge");
    expect(actionGroup("ban")).toBe("block");
  });

  it("is pre-filled from the URL; an unknown action is a ban", () => {
    expect(prefillOf("?ip=203.0.113.9&action=captcha").action).toBe("captcha");
    expect(prefillOf("?ip=203.0.113.9&action=challenge").action).toBe(
      "challenge",
    );
    expect(prefillOf("?ip=203.0.113.9&action=quarantine").action).toBe("ban");
  });
});

describe("the bans screens", () => {
  it("list a CAPTCHA ban as CAPTCHA, beside a ban", async () => {
    renderApp({
      path: "/bans",
      routes: {
        "GET /bans": () => ({
          body: {
            items: [
              ban("b1", { action: "captcha" }),
              ban("b2", { subject: { type: "ip", value: "198.51.100.8" } }),
            ],
          },
        }),
      },
    });
    const rows = await page().findAllByTestId("ban-row", {}, LOADED);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("CAPTCHA");
    expect(rows[1]?.textContent).not.toContain("CAPTCHA");
    expect(rows[1]?.textContent).toContain("ban");
  });

  it("make a CAPTCHA ban from the form, sending captcha", async () => {
    const { api } = renderApp({
      path: "/bans/new?scope=global&ip=203.0.113.9&action=captcha&duration=24h&reason=failures",
      routes: {
        "POST /bans": (call: MockCall) => ({
          status: 201,
          body: ban("b5", { action: (call.body as { action: string }).action }),
        }),
      },
    });
    const select = (await page().findByTestId(
      "ban-action",
      {},
      LOADED,
    )) as HTMLSelectElement;
    expect(select.value).toBe("captcha");
    expect([...select.options].map((option) => option.textContent)).toEqual([
      "Ban",
      "Challenge",
      "Ask for a CAPTCHA token",
    ]);
    fireEvent.click(page().getByTestId("ban-submit"));
    await page().findByTestId("ban-created", {}, LOADED);
    const sent = api.calls.find(
      (c) => c.method === "POST" && c.path === "/bans",
    )!;
    expect((sent.body as { action: string }).action).toBe("captcha");
  });
});
