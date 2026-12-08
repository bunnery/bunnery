/**
 * The forms' shared layout (layout PR 5d): each is a page header with a
 * link back to its list, a card of `.form-grid` fields (no filter row), and
 * its submit in the kit's action bar.
 */
import { describe, expect, it } from "bun:test";
import { expectAbsent } from "../../harness/assert";
import { LOADED, page, setupDom } from "./dom";
import { renderApp } from "./renderApp";

setupDom();

/** Each form: where it is, its submit's test id and its breadcrumb. */
const FORMS = [
  ["/bans/new?scope=service%3Acheckout", "ban-submit", "Bans"],
  ["/agents/new?scope=service%3Acheckout", "agent-create", "Agents"],
  ["/services/new?scope=global", "service-save", "Services"],
  ["/lists/new?scope=global", "lists-new-submit", "Lists"],
  ["/rules/new?scope=global", "rule-save", "Request rules"],
] as const;

describe("a form", () => {
  for (const [path, submit, back] of FORMS) {
    it(`${path.split("?")[0]}: a header back to ${back}, a card of form grid, the submit in the action bar`, async () => {
      renderApp({ path });
      const button = await page().findByTestId(submit, {}, LOADED);
      expect(button.closest(".action-bar")).toBeTruthy();
      const form = button.closest("form") ?? document.querySelector("form");
      expect(form?.querySelector(".card .form-grid")).toBeTruthy();
      expectAbsent(document.querySelector(".screen .filters"), "a filter row");
      const crumb = page()
        .getByRole("navigation", { name: "Breadcrumb" })
        .querySelector("a");
      expect(crumb?.textContent).toBe(back);
    });
  }
});
