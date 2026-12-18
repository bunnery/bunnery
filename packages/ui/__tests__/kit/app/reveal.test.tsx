/**
 * The kit's loading-to-content transition (`app/kit/components/reveal.ts`):
 * content that takes a loading state's place is marked entering, a
 * background refetch never marks it again, reduced motion marks nothing,
 * and none of it leaves a timer, a listener or a stray copy behind.
 */
import type { QueryClient as QueryClientType } from "@tanstack/react-query";
import type { Window as HappyWindow } from "happy-dom";
import type { ReactNode } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "bun:test";
import { StrictMode, useState } from "react";
import { expectAbsent, expectNone } from "../../harness/assert";
import { HandleLedger, nativeSleep } from "../../harness/handleLedger";
import { act, cleanup, fireEvent, render, setupDom, waitFor } from "./dom";

setupDom();

/** Loaded after the DOM exists. */
const { QueryClient, QueryClientProvider, useQuery } =
  await import("@tanstack/react-query");
const { Spinner } = await import("../../../app/kit/components/Spinner");
const { ENTER_ATTRIBUTE, LEAVE_ATTRIBUTE, revealOnLeave } =
  await import("../../../app/kit/components/reveal");

beforeAll(() => {
  // React adds one `selectionchange` listener per document, with its first
  // root, and never removes it. Make it here, before any ledger records:
  // under `--randomize` the ledger case can be the file's first render.
  render(<div />);
  cleanup();
});

/** Undoes what a test set up. */
const undo: (() => void)[] = [];
afterEach(() => {
  cleanup();
  for (const step of undo.splice(0).reverse()) step();
});

/** Lets the commit's microtask (the reveal) run. */
async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

/** Sets happy-dom's `prefers-reduced-motion` for one test. */
function reducedMotion(value: "reduce" | "no-preference"): void {
  const device = (window as unknown as HappyWindow).happyDOM.settings.device;
  const before = device.prefersReducedMotion;
  device.prefersReducedMotion = value;
  undo.push(() => {
    device.prefersReducedMotion = before;
  });
}

/** Counts every time any element in `root` gains the entering mark. */
function countEntering(root: Element): { count: () => number } {
  let count = 0;
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if ((record.target as Element).hasAttribute(ENTER_ATTRIBUTE)) count += 1;
    }
  });
  observer.observe(root, {
    subtree: true,
    attributes: true,
    attributeFilter: [ENTER_ATTRIBUTE],
  });
  undo.push(() => observer.disconnect());
  return { count: () => count };
}

/** A panel whose loading state a test flips by hand. */
function Panel({
  loading,
  wrapped = false,
}: {
  loading: boolean;
  wrapped?: boolean;
}) {
  if (loading) {
    const spinner = <Spinner label="Loading the queues" />;
    return (
      <section data-testid="panel">
        <h2>Queues</h2>
        {wrapped ? <div className="card">{spinner}</div> : spinner}
      </section>
    );
  }
  return (
    <section data-testid="panel">
      <h2>Queues</h2>
      <table data-testid="content">
        <tbody>
          <tr>
            <td>emails</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

describe("content arriving after a loading state", () => {
  it("is marked entering once the spinner gives way, and the heading beside it is not", async () => {
    const view = render(<Panel loading />);
    const heading = view.getByRole("heading", { name: "Queues" });
    expect(view.getByRole("status").textContent).toBe("Loading the queues");
    view.rerender(<Panel loading={false} />);
    await flush();
    const content = view.getByTestId("content");
    expect(content.hasAttribute(ENTER_ATTRIBUTE)).toBe(true);
    expect(heading.hasAttribute(ENTER_ATTRIBUTE)).toBe(false);
    expectAbsent(view.queryByRole("status"), "the spinner");
  });

  it("finds the content when it replaced the spinner's wrapper rather than the spinner", async () => {
    const view = render(
      <Panel
        loading
        wrapped
      />,
    );
    view.rerender(
      <Panel
        loading={false}
        wrapped
      />,
    );
    await flush();
    expect(view.getByTestId("content").hasAttribute(ENTER_ATTRIBUTE)).toBe(
      true,
    );
  });

  it("drops the mark when its own fade ends, not when a child's animation does", async () => {
    const view = render(<Panel loading />);
    view.rerender(<Panel loading={false} />);
    await flush();
    const content = view.getByTestId("content");
    fireEvent.animationEnd(content.querySelector("td")!);
    expect(content.hasAttribute(ENTER_ATTRIBUTE)).toBe(true);
    fireEvent.animationEnd(content);
    expect(content.hasAttribute(ENTER_ATTRIBUTE)).toBe(false);
  });

  it("leaves no copy of the spinner where no stylesheet animates it", async () => {
    const view = render(<Panel loading />);
    view.rerender(<Panel loading={false} />);
    await flush();
    expectNone(
      document.querySelectorAll(`[${LEAVE_ATTRIBUTE}]`),
      "leaving copies",
    );
  });

  it("marks nothing when the loading state closes with nothing in its place", async () => {
    function Toggle({ open }: { open: boolean }) {
      return (
        <div data-testid="box">
          <p>Details</p>
          {open && <Spinner label="Loading the schema" />}
        </div>
      );
    }
    const view = render(<Toggle open />);
    const entering = countEntering(view.getByTestId("box"));
    view.rerender(<Toggle open={false} />);
    await flush();
    expect(entering.count()).toBe(0);
  });

  it("marks nothing on mount under StrictMode's second ref pass", async () => {
    const view = render(
      <StrictMode>
        <div data-testid="box">
          <p>Before</p>
          <Spinner label="Loading" />
        </div>
      </StrictMode>,
    );
    await flush();
    expectNone(
      view.getByTestId("box").querySelectorAll(`[${ENTER_ATTRIBUTE}]`),
      "entering elements",
    );
  });

  it("works for a skeleton that takes the ref", async () => {
    function Sessions({ loading }: { loading: boolean }) {
      return (
        <div data-testid="screen">
          {loading ? (
            <div
              ref={revealOnLeave}
              className="card"
              aria-busy="true"
            />
          ) : (
            <form data-testid="form" />
          )}
        </div>
      );
    }
    const view = render(<Sessions loading />);
    view.rerender(<Sessions loading={false} />);
    await flush();
    expect(view.getByTestId("form").hasAttribute(ENTER_ATTRIBUTE)).toBe(true);
  });
});

describe("a background refetch", () => {
  /** A query client with retries off, closed after the test. */
  function client(): QueryClientType {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    undo.push(() => queryClient.clear());
    return queryClient;
  }

  /** The queues, from a counter that changes on every read. */
  function useQueues() {
    const [reads] = useState(() => ({ n: 0 }));
    return useQuery({
      queryKey: ["queues"],
      queryFn: async () => {
        // Long enough for the fetching state to render before the data lands.
        await nativeSleep(10);
        reads.n += 1;
        return [`emails (read ${reads.n})`];
      },
    });
  }

  /** The kit's pattern: the spinner only while nothing has loaded. */
  function Queues() {
    const queues = useQueues();
    return (
      <div data-testid="root">
        {queues.isPending ? (
          <Spinner label="Loading queues" />
        ) : (
          <ul data-testid="content">
            <li>{queues.data?.[0]}</li>
          </ul>
        )}
      </div>
    );
  }

  /** The wrong pattern, for the negative control: the spinner on every fetch. */
  function QueuesSpinningOnEveryFetch() {
    const queues = useQueues();
    return (
      <div data-testid="root">
        {queues.isFetching ? (
          <Spinner label="Loading queues" />
        ) : (
          <ul data-testid="content">
            <li>{queues.data?.[0]}</li>
          </ul>
        )}
      </div>
    );
  }

  /** Renders `screen`, waits for the first load, refetches and waits for the new data; returns how many times content was marked entering. */
  async function loadThenRefetch(screen: ReactNode): Promise<number> {
    const queryClient = client();
    const view = render(
      <QueryClientProvider client={queryClient}>{screen}</QueryClientProvider>,
    );
    const entering = countEntering(view.getByTestId("root"));
    await waitFor(() => {
      expect(view.getByTestId("content").textContent).toBe("emails (read 1)");
    });
    await flush();
    fireEvent.animationEnd(view.getByTestId("content"));
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ["queues"] });
    });
    await waitFor(() => {
      expect(view.getByTestId("content").textContent).toBe("emails (read 2)");
    });
    await flush();
    return entering.count();
  }

  it("does not replay the transition", async () => {
    expect(await loadThenRefetch(<Queues />)).toBe(1);
  });

  it("negative control: the count sees a replay when a screen shows the spinner on every fetch", async () => {
    expect(await loadThenRefetch(<QueuesSpinningOnEveryFetch />)).toBe(2);
  });
});

describe("reduced motion", () => {
  it("marks nothing: the content arrives at once", async () => {
    reducedMotion("reduce");
    expect(matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
    const view = render(<Panel loading />);
    view.rerender(<Panel loading={false} />);
    await flush();
    expect(view.getByTestId("content").hasAttribute(ENTER_ATTRIBUTE)).toBe(
      false,
    );
  });

  it("the stylesheet removes the motion and keeps the fades to opacity", () => {
    const css = readFileSync(
      join(import.meta.dir, "../../../app/kit/styles/base.css"),
      "utf8",
    );
    const keyframes = (name: string) =>
      css.match(new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\}`))?.[1] ??
      "";
    for (const name of ["kit-appear", "kit-enter", "kit-leave"]) {
      const body = keyframes(name);
      expect(body).toContain("opacity");
      expect(body).not.toContain("transform");
    }
    expect(css).toMatch(/\[data-enter\] \{\s*animation: kit-enter 200ms/);
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*\*,\s*\*::before,\s*\*::after \{\s*animation-duration: 0\.01ms !important;/,
    );
  });
});

describe("the transition leaves nothing behind", () => {
  it("opens no timer, frame or listener on the window or document", async () => {
    const ledger = new HandleLedger();
    ledger.install();
    undo.push(() => {
      ledger.disposeAll();
      ledger.uninstall();
    });
    const view = render(<Panel loading />);
    view.rerender(<Panel loading={false} />);
    await flush();
    act(() => view.unmount());
    await nativeSleep(20);
    ledger.assertNoneOpen();
  });
});
