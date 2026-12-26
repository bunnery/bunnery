/**
 * The kit's `Pager` is not drawn under an empty list: an empty first page has
 * nothing to page through, so the screen's empty state stands alone. An
 * empty page further on keeps the pager (Previous leads back), and so does a
 * page the API says has more. The negative control is the list with rows:
 * the same pager is drawn.
 */
import { afterEach, describe, expect, it } from "bun:test";
import { cleanup, render, setupDom } from "./dom";

setupDom();

/** Loaded after the DOM exists. */
const { Pager } = await import("../../../app/kit/components/Pager");

afterEach(() => {
  cleanup();
});

/** Renders a pager with these props and returns its `<nav>`, or `null`. */
function pagerOf(props: {
  offset?: number;
  total?: number | null;
  itemCount?: number;
  hasMore?: boolean;
  walk?: { canNext: boolean; canPrev: boolean; unnumbered?: boolean };
}): Element | null {
  const { container } = render(
    <div>
      <Pager
        offset={props.offset ?? 0}
        limit={20}
        onChange={() => {}}
        {...(props.total === undefined ? {} : { total: props.total })}
        {...(props.itemCount === undefined
          ? {}
          : { itemCount: props.itemCount })}
        {...(props.hasMore === undefined ? {} : { hasMore: props.hasMore })}
        {...(props.walk === undefined ? {} : { walk: props.walk })}
      />
    </div>,
  );
  return container.querySelector("nav.pager");
}

describe("the pager under an empty list", () => {
  it("is not drawn for an empty list, counted or not", () => {
    expect(pagerOf({ total: 0, itemCount: 0 }), "a total of 0").toBeNull();
    cleanup();
    expect(pagerOf({ total: 0 }), "a total of 0, no row count").toBeNull();
    cleanup();
    expect(pagerOf({ itemCount: 0 }), "no total, no rows").toBeNull();
    cleanup();
    expect(
      pagerOf({ itemCount: 0, hasMore: false }),
      "no rows, and the API says no more",
    ).toBeNull();
    cleanup();
    expect(
      pagerOf({
        itemCount: 0,
        walk: { canNext: false, canPrev: false, unnumbered: true },
      }),
      "a walked list with no rows and nowhere to walk",
    ).toBeNull();
  });

  it("stays where there is somewhere to go", () => {
    expect(
      pagerOf({ offset: 40, total: 30, itemCount: 0 }),
      "an empty page past the end: Previous leads back",
    ).not.toBeNull();
    cleanup();
    expect(
      pagerOf({ itemCount: 0, hasMore: true }),
      "an empty page the API says has more",
    ).not.toBeNull();
    cleanup();
    expect(
      pagerOf({ itemCount: 0, walk: { canNext: false, canPrev: true } }),
      "a walked empty page that can walk back",
    ).not.toBeNull();
  });

  it("is drawn over a list with rows (the control)", () => {
    const nav = pagerOf({ total: 3, itemCount: 3 });
    expect(nav, "the pager over three rows").not.toBeNull();
    expect(nav?.textContent).toContain("1–3 of 3");
    cleanup();
    expect(
      pagerOf({ itemCount: undefined }),
      "rows not counted: the pager cannot tell, so it stays",
    ).not.toBeNull();
  });
});
