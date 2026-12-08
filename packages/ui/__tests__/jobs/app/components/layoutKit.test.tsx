/**
 * The kit's page components (layout PR 3): `PageHeader`, `Toolbar`,
 * `StatStrip`, `DetailLayout`, and the `Table`'s empty state, card labels
 * and column priorities; and `SectionNav` (layout PR 5d). What they look like at each width is measured in
 * Chrome (`__tests__/kit/e2e/frame.e2e.test.ts`): happy-dom has no layout.
 */
import { describe, expect, it } from "bun:test";
import { DetailLayout } from "../../../../app/kit/components/DetailLayout";
import { EmptyState } from "../../../../app/kit/components/EmptyState";
import { PageHeader } from "../../../../app/kit/components/PageHeader";
import { SectionNav } from "../../../../app/kit/components/SectionNav";
import { StatStrip } from "../../../../app/kit/components/StatStrip";
import { Table } from "../../../../app/kit/components/Table";
import { labelColumns } from "../../../../app/kit/components/tableColumns";
import { Toolbar } from "../../../../app/kit/components/Toolbar";
import type { NavigateOptions } from "../../../../app/kit/routing";
import { RouterContext } from "../../../../app/kit/routing";
import { expectAbsent, expectNone } from "../../../harness/assert";
import { act, fireEvent, page, render, setupDom } from "../dom";

setupDom();

/** A small table: a header with priorities, two rows. */
function Pets({ rows = 2, empty }: { rows?: number; empty?: boolean }) {
  return (
    <Table
      label="Pets"
      testId="pets"
      empty={empty ? <EmptyState title="No pets yet" /> : undefined}
    >
      <thead>
        <tr>
          <th>Name</th>
          <th data-priority="2">Kind</th>
          <th data-priority="3">Age</th>
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: rows }, (_, index) => (
          <tr key={index}>
            <td>pet-{index}</td>
            <td>cat</td>
            <td data-label="Years">{index}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

describe("Table", () => {
  it("labels each cell with its column's header and copies the column's priority", () => {
    render(<Pets />);
    const table = page().getByTestId("pets");
    const [name, kind, age] = [
      ...table.querySelectorAll("tbody tr:first-child td"),
    ];
    expect(name.getAttribute("data-label")).toBe("Name");
    expect(kind.getAttribute("data-label")).toBe("Kind");
    expect(kind.getAttribute("data-priority")).toBe("2");
    // A cell's own label is kept; the priority still comes from the column.
    expect(age.getAttribute("data-label")).toBe("Years");
    expect(age.getAttribute("data-priority")).toBe("3");
    expect(name.hasAttribute("data-priority")).toBe(false);
    // Cards by default.
    expect(table.closest(".table-wrap")!.hasAttribute("data-cards")).toBe(true);
  });

  it("labels rows added later", async () => {
    const { rerender } = render(<Pets rows={1} />);
    rerender(<Pets rows={3} />);
    // The observer runs as a microtask.
    await act(async () => {});
    const cells = page()
      .getByTestId("pets")
      .querySelectorAll("tbody tr:last-child td");
    expect(cells[0].getAttribute("data-label")).toBe("Name");
    expect(cells[1].getAttribute("data-priority")).toBe("2");
  });

  it("shows the empty state instead of the table, header and all", () => {
    render(<Pets empty />);
    expect(page().getByText("No pets yet")).toBeTruthy();
    expectAbsent(page().queryByTestId("pets"), "the table");
    expectAbsent(page().queryByRole("region"), "the table's region");
  });

  it("keeps the table with cards={false}", () => {
    render(
      <Table
        label="Grid"
        cards={false}
      >
        <tbody>
          <tr>
            <td>1</td>
          </tr>
        </tbody>
      </Table>,
    );
    expect(page().getByRole("region").hasAttribute("data-cards")).toBe(false);
  });
});

describe("labelColumns", () => {
  it("counts a header spanning columns for each, and follows a renamed header", () => {
    const table = document.createElement("table");
    table.innerHTML =
      '<thead><tr><th colspan="2">When</th><th>What</th></tr></thead>' +
      "<tbody><tr><td>day</td><td>hour</td><td>thing</td></tr></tbody>";
    labelColumns(table);
    const labels = () =>
      [...table.querySelectorAll("td")].map((cell) =>
        cell.getAttribute("data-label"),
      );
    expect(labels()).toEqual(["When", "When", "What"]);
    table.querySelector("th:last-child")!.textContent = "Event";
    labelColumns(table);
    expect(labels()).toEqual(["When", "When", "Event"]);
  });

  it("leaves a table with no header alone", () => {
    const table = document.createElement("table");
    table.innerHTML = "<tbody><tr><td>x</td></tr></tbody>";
    labelColumns(table);
    expect(table.querySelector("td")!.hasAttribute("data-label")).toBe(false);
  });
});

describe("PageHeader", () => {
  it("draws the breadcrumb, the one h1 with its badges, the description and the actions", () => {
    render(
      <PageHeader
        title="Address 203.0.113.78"
        breadcrumb={[<a href="/bans">Bans</a>]}
        badges={<span className="badge">Expired</span>}
        description="Banned by the probe-scan rule."
        actions={<button type="button">Lift</button>}
      />,
    );
    const crumbs = page().getByRole("navigation", { name: "Breadcrumb" });
    expect(crumbs.textContent).toBe("Bans / ");
    const heading = page().getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("Address 203.0.113.78");
    expect(heading.className).toBe("screen-title");
    expect(page().getByText("Expired")).toBeTruthy();
    expect(page().getByText("Banned by the probe-scan rule.")).toBeTruthy();
    expect(page().getByRole("button", { name: "Lift" })).toBeTruthy();
    // No landmark of its own: the page's one banner is the app header.
    expectNone(page().queryAllByRole("banner"), "banners");
  });

  it("draws only the title when given nothing else", () => {
    render(<PageHeader title="Bans" />);
    expectAbsent(
      page().queryByRole("navigation", { name: "Breadcrumb" }),
      "a breadcrumb",
    );
    expectAbsent(document.querySelector(".page-header-actions"), "actions");
  });
});

describe("Toolbar", () => {
  it("shows search and inline filters, the rest behind a counted Filters button", () => {
    render(
      <Toolbar
        label="Filters"
        search={<input aria-label="Search" />}
        filters={<select aria-label="State" />}
        more={<select aria-label="Source" />}
        activeCount={2}
      />,
    );
    const bar = page().getByRole("group", { name: "Filters" });
    expect(bar.querySelector(".toolbar-filters select")).toBeTruthy();
    const button = page().getByRole("button", { name: "Filters (2)" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    const panel = page().getByTestId("toolbar-panel");
    expect(panel.hidden).toBe(true);
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(panel.hidden).toBe(false);
    expect(panel.querySelector('select[aria-label="Source"]')).toBeTruthy();
  });

  it("has no Filters button with nothing to hide, and submits as a form when asked", () => {
    let submitted = 0;
    render(
      <Toolbar
        label="Search"
        search={<input aria-label="Search" />}
        onSubmit={() => submitted++}
      />,
    );
    expectAbsent(page().queryByTestId("toolbar-more"), "a Filters button");
    const form = page().getByRole("form", { name: "Search" });
    fireEvent.submit(form);
    expect(submitted).toBe(1);
  });
});

describe("StatStrip", () => {
  it("is a definition list of label and figure, with its count for the row", () => {
    render(
      <StatStrip
        label="Summary"
        items={[
          { label: "Refused", value: "1,333", hint: "▲ 12%", tone: "danger" },
          { label: "Bans", value: "39" },
        ]}
      />,
    );
    const strip = document.querySelector("dl.stat-strip")!;
    expect(strip.getAttribute("aria-label")).toBe("Summary");
    expect(strip.getAttribute("data-count")).toBe("2");
    expect(
      [...strip.querySelectorAll("dt")].map((term) => term.textContent),
    ).toEqual(["Refused", "Bans"]);
    expect(strip.querySelector(".stat-strip-value-danger")!.textContent).toBe(
      "1,333",
    );
    expect(strip.querySelector(".stat-strip-hint")!.textContent).toBe("▲ 12%");
  });
});

describe("DetailLayout", () => {
  it("puts the side first in the document, marked so the wide layout gives it a column", () => {
    render(
      <DetailLayout side={<p>Status</p>}>
        <p>Facts</p>
      </DetailLayout>,
    );
    const layout = document.querySelector(".detail-layout")!;
    expect(layout.hasAttribute("data-side")).toBe(true);
    expect([...layout.children].map((child) => child.className)).toEqual([
      "detail-layout-side",
      "detail-layout-main",
    ]);
  });

  it("is one column without a side", () => {
    render(
      <DetailLayout>
        <p>Facts</p>
      </DetailLayout>,
    );
    const layout = document.querySelector(".detail-layout")!;
    expect(layout.hasAttribute("data-side")).toBe(false);
    expect(layout.children).toHaveLength(1);
  });
});

/** A router over a fixed location that records each navigation. */
function fakeRouter(search: string) {
  const navigations: { to: string; options?: NavigateOptions }[] = [];
  const value = {
    basePath: "/app",
    location: { path: "/policies", search },
    navigate: (to: string, options?: NavigateOptions) => {
      navigations.push(options === undefined ? { to } : { to, options });
    },
    href: (to: string) => `/app${to}`,
  };
  return { value, navigations };
}

/** Three sections, as a long form names them. */
const SECTIONS = [
  { value: "general", label: "General" },
  { value: "limits", label: "Rate limits" },
  { value: "rules", label: "Request rules" },
] as const;

describe("SectionNav", () => {
  it("links each section in the URL, the other parameters kept and the default left out; the selected one is current and names the body", () => {
    const { value } = fakeRouter("?scope=global&tab=limits");
    render(
      <RouterContext value={value}>
        <SectionNav
          items={SECTIONS}
          param="tab"
          defaultValue="general"
          label="Policy layers"
          testId="sections"
        >
          <p>The limits</p>
        </SectionNav>
      </RouterContext>,
    );
    const nav = page().getByRole("navigation", { name: "Policy layers" });
    const links = [...nav.querySelectorAll("a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/app/policies?scope=global",
      "/app/policies?scope=global&tab=limits",
      "/app/policies?scope=global&tab=rules",
    ]);
    expect(links.map((link) => link.getAttribute("aria-current"))).toEqual([
      null,
      "page",
      null,
    ]);
    const body = page().getByRole("region", { name: "Rate limits" });
    expect(body.textContent).toBe("The limits");
    // The nav comes first, so reading and tab order go nav, then the section.
    expect(
      [...page().getByTestId("sections").children].map((el) => el.className),
    ).toEqual(["section-nav", "section-nav-body"]);
  });

  it("selects the default when the parameter names no section, and a click replaces the history entry", () => {
    const { value, navigations } = fakeRouter("?tab=nope");
    render(
      <RouterContext value={value}>
        <SectionNav
          items={SECTIONS}
          param="tab"
          defaultValue="general"
          label="Policy layers"
        >
          <p>General</p>
        </SectionNav>
      </RouterContext>,
    );
    expect(
      page()
        .getByRole("link", { name: "General" })
        .getAttribute("aria-current"),
    ).toBe("page");
    fireEvent.click(page().getByRole("link", { name: "Request rules" }));
    expect(navigations).toEqual([
      { to: "/policies?tab=rules", options: { replace: true } },
    ]);
    // A modified click is the browser's (a new tab), not a navigation here.
    fireEvent.click(page().getByRole("link", { name: "Rate limits" }), {
      ctrlKey: true,
    });
    expect(navigations).toHaveLength(1);
  });
});
