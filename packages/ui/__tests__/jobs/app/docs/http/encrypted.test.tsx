/**
 * The jobs console's HTTP reference, mounted or embedded with the host's
 * `encryptor`: a try-it goes encrypted even though the API's own document
 * marks no operation `x-bunnery-encryption`, as `createJobsApi().openapi()`
 * does when the app puts `encryptedRoute()` in front of the API's router and
 * leaves `encrypted` unset. Every route of the console's own API is behind
 * that route, so the console encrypts every call it makes, marks or none.
 * `createJobsApi({ encrypted })` marks the API's own document for the
 * standalone docs viewer, whose rule (a try-it encrypted only for a marked
 * operation, `app/docs/encryptedFetch.ts`) is not the console's: its
 * reference sends through the console's own client
 * (`app/jobs/screens/docs/http/index.tsx`), whose `fetch` is the kit's
 * `mountFetch` over the encryptor for every request. The negative control
 * is the same try-it without the encryptor, which goes plain.
 *
 * The served console (`jobsUi({ encryption })`) is the same client over
 * `servedFetch`, proved in Chrome by `__tests__/kit/e2e/encryptedMount.e2e.test.ts`.
 */
import type { MountedUi } from "../../../../../lib/kit/browser/mount";
import type { JobsMountOptions } from "../../../../../lib/jobs/mount";
import type { SpecDocument } from "../../../../../app/jobs/api/docs";
import type { RecordedCall } from "../../mockFetch";
import { afterEach, beforeAll, describe, expect, it } from "bun:test";
import {
  act,
  cleanup,
  fireEvent,
  LOADED,
  render,
  setupDom,
  within,
} from "../../dom";
import { mockFetch } from "../../mockFetch";
import { defaultHandlers } from "../../renderApp";
import { openApiFixture } from "./openapiFixture";

setupDom();

/** Loaded after the DOM exists: react-dom decides at evaluation whether one does. */
const { mountJobsApp } = await import("../../../../../app/jobs/mountApp");
const { JobsConsoleWith } = await import("../../../../../app/jobs/JobsConsole");

/** The API's own document, as `createJobsApi().openapi()` serves it. */
let doc: SpecDocument;

beforeAll(async () => {
  doc = await openApiFixture({});
});

/** Undoes what a test set up. */
const undo: (() => void)[] = [];
afterEach(() => {
  cleanup();
  for (const step of undo.splice(0).reverse()) step();
});

/** A stand-in encryptor: marks each request it sends with `x-sealed: 1`, then hands it to the host's `fetch`. */
const encryptor = {
  "~fetch": (options?: { fetch?: (request: Request) => Promise<Response> }) =>
    Promise.resolve((input: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      headers.set("x-sealed", "1");
      return options!.fetch!(
        new Request(new URL(input, "http://localhost").href, {
          ...init,
          headers,
        }),
      );
    }),
  "~channel": () => Promise.reject(new Error("no channel here")),
};

/** How the console is put on the page. */
type Placement = "mount" | "embed";

/**
 * Puts the console at `/jobs/docs/http/listQueues` over the API's own
 * document, with or without the encryptor, sends the operation's try-it, and
 * answers every call the API was sent and those that came after the click.
 */
async function tryIt(
  placement: Placement,
  encrypted: boolean,
): Promise<{ calls: RecordedCall[]; afterSend: RecordedCall[] }> {
  const api = mockFetch({
    ...defaultHandlers(),
    "GET /openapi.json": { body: doc },
  });
  const fetch = (input: string, init: RequestInit) => api.fetch(input, init);
  const options: Partial<JobsMountOptions> = encrypted
    ? { fetch, encryptor }
    : { fetch };
  const before = window.location.href;
  window.history.replaceState(null, "", "/jobs/docs/http/listQueues");
  undo.push(() => window.history.replaceState(null, "", before));
  let root: HTMLElement;
  if (placement === "mount") {
    const element = document.createElement("section");
    document.body.append(element);
    undo.push(() => element.remove());
    let ui: MountedUi | undefined;
    act(() => {
      ui = mountJobsApp(
        element,
        { apiBase: "/jobs-api", basePath: "/jobs", ...options },
        { live: { disabled: true }, retry: false },
      );
    });
    undo.push(() => act(() => ui!.unmount()));
    root = element.querySelector<HTMLElement>('[data-bun-ui="jobs"]')!;
  } else {
    const { container } = render(
      <JobsConsoleWith
        apiBase="/jobs-api"
        basePath="/jobs"
        {...options}
        internals={{ live: { disabled: true }, retry: false }}
      />,
    );
    root = container.querySelector<HTMLElement>('[data-bun-ui="jobs"]')!;
  }
  const panel = await within(root).findByTestId("tryit", {}, LOADED);
  const sent = api.calls.length;
  fireEvent.click(within(panel).getByRole("button", { name: "Send GET" }));
  await within(root).findByTestId("tryit-result", {}, LOADED);
  return { calls: api.calls, afterSend: api.calls.slice(sent) };
}

describe("the jobs console's HTTP reference with the host's encryptor", () => {
  it("reads a document of the API's own that marks no operation encrypted", () => {
    // What makes the standalone viewer's rule send a try-it plain here.
    expect(JSON.stringify(doc)).not.toContain("x-bunnery-encryption");
    const paths = doc.paths as Record<
      string,
      Record<string, { operationId?: string }>
    >;
    expect(paths["/queues"].get.operationId).toBe("listQueues");
  });

  for (const placement of ["mount", "embed"] as const) {
    it(`${placement}: the try-it goes encrypted, as every other call does`, async () => {
      const { calls, afterSend } = await tryIt(placement, true);
      const tried = afterSend.filter(
        (call) => call.method === "GET" && call.path === "/queues",
      );
      expect(tried).toHaveLength(1);
      expect(tried[0].headers["x-sealed"]).toBe("1");
      // The document's read and the console's own calls too.
      expect(calls.some((call) => call.path === "/openapi.json")).toBe(true);
      for (const call of calls) {
        const where = `${call.method} ${call.path}`;
        expect({ where, sealed: call.headers["x-sealed"] }).toEqual({
          where,
          sealed: "1",
        });
      }
    });

    it(`${placement}, negative control without the encryptor: the same try-it goes plain`, async () => {
      const { afterSend } = await tryIt(placement, false);
      const tried = afterSend.filter(
        (call) => call.method === "GET" && call.path === "/queues",
      );
      expect(tried).toHaveLength(1);
      expect(tried[0].headers["x-sealed"]).toBeUndefined();
    });
  }
});
