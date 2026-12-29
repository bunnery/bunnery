import type { ProviderValidationDto } from "../../../../app/jobs/api/types";
import type { MockReply } from "../mockFetch";
import { describe, expect, it } from "bun:test";
import { validationSummary } from "../../../../app/jobs/screens/providers/providerText";
import {
  fireEvent,
  LOADED,
  page,
  setupDom,
  visit,
  waitFor,
  within,
} from "../dom";
import { metaFixture, permissionsFixture } from "../fixtures";
import { renderApp } from "../renderApp";
import { providerList as list, providerFixture as provider } from "./fixtures";

setupDom();

/**
 * The Providers screen (`/providers`): the compute providers configured in
 * the API's process, their readiness, "Test connection" (`POST
 * /providers/:id/validate`) and their config schema.
 *
 * The rules it keeps: the screen and its nav entry need the opt-in
 * `providers.read` and the routes served (`features.providers`); Test
 * connection needs the opt-in `providers.validate` (never read-only) and a
 * provider with a preflight; a failed preflight is an answer saying whose
 * problem it is, not an error.
 */

/** The path of a provider's route, as the mock matches it. */
function path(id: string, tail: string): string {
  return `/providers/${encodeURIComponent(id)}${tail}`;
}

/** Every grant, the two opt-in provider actions included. */
const BOTH = permissionsFixture({
  "providers.read": true,
  "providers.validate": true,
});

/** Opens `/providers` with these handlers, and resolves the screen. */
async function openScreen(handlers: Record<string, MockReply> = {}) {
  visit("/jobs/providers");
  const rendered = renderApp({
    handlers: {
      "GET /meta/permissions": { body: BOTH },
      "GET /providers": { body: list([provider()]) },
      ...handlers,
    },
  });
  const screen = await page().findByTestId("providers-screen", {}, LOADED);
  return { ...rendered, screen };
}

/** The card of provider `id`, once it rendered. */
async function card(id = provider().id): Promise<HTMLElement> {
  return page().findByTestId(`provider-${id}`, {}, LOADED);
}

describe("the Providers screen", () => {
  it("shows a ready summoner's declared isolation in words; Not declared, or no row, otherwise", async () => {
    const ids = {
      declared: "@acme/a@1.0.0~1",
      silent: "@acme/b@1.0.0~1",
      pending: "@acme/c@1.0.0~1",
      execute: "@acme/d@1.0.0~1",
    };
    await openScreen({
      "GET /providers": {
        body: list([
          provider({
            id: ids.declared,
            isolation: {
              boundary: "container",
              perJob: false,
              egress: "restricted",
            },
          }),
          provider({ id: ids.silent }),
          provider({ id: ids.pending, readiness: "pending" }),
          provider({ id: ids.execute, facets: ["execute"] }),
        ]),
      },
    });
    const declared = within(await card(ids.declared)).getByTestId(
      "provider-isolation",
    );
    expect(declared.textContent).toBe(
      "Container, shared by a unit's jobs, restricted network access",
    );
    expect(
      within(await card(ids.silent)).getByTestId("provider-isolation")
        .textContent,
    ).toBe("Not declared, so none is promised");
    // Pending, or no summon facet: nothing declared to show, so no row.
    expect(
      within(await card(ids.pending)).queryByTestId("provider-isolation"),
    ).toBeNull();
    expect(
      within(await card(ids.execute)).queryByTestId("provider-isolation"),
    ).toBeNull();
  });

  it("lists each provider with its readiness, id, package and facts", async () => {
    await openScreen({
      "GET /providers": {
        body: list([
          provider(),
          provider({
            id: "@acme/bun-jobs-fly@0.3.0~1",
            provider: {
              ...provider().provider,
              name: "@acme/bun-jobs-fly",
              version: "0.3.0",
              kind: "fly",
              displayName: undefined,
            },
            readiness: "pending",
            facts: {},
          }),
        ]),
      },
    });
    const ecs = await card();
    expect(within(ecs).getByTestId("provider-readiness").textContent).toBe(
      "Ready",
    );
    expect(ecs.textContent).toContain("@acme/bun-jobs-ecs@1.2.0~1");
    expect(ecs.textContent).toContain("jobs-prod");
    const fly = await card("@acme/bun-jobs-fly@0.3.0~1");
    expect(within(fly).getByTestId("provider-readiness").textContent).toBe(
      "Pending",
    );
    // No display name: the kind names it.
    expect(page().getByText("fly", { selector: "h2, h3" })).not.toBeNull();
  });

  it("shows each provider's facets and the API's facet versions", async () => {
    await openScreen({
      "GET /providers": {
        body: list([
          provider(),
          provider({
            id: "@bunnery/jobs:https@0.1.0~1",
            provider: {
              name: "@bunnery/jobs:https",
              version: "0.1.0",
              kind: "https",
              displayName: "HTTPS",
              apiVersion: { core: "0.1", execute: "0.1" },
            },
            facets: ["execute"],
            facts: { scheme: "https", host: "worker.example.com" },
            preflight: false,
            configSchema: false,
          }),
          provider({
            id: "@acme/bun-jobs-new@1.0.0~1",
            facets: ["summon", "teleport" as "summon"],
          }),
        ]),
      },
    });
    const ecs = await card();
    expect(within(ecs).getByTestId("provider-facet-summon").textContent).toBe(
      "Summon",
    );
    expect(within(ecs).queryByTestId("provider-facet-execute")).toBeNull();
    const https = await card("@bunnery/jobs:https@0.1.0~1");
    expect(
      within(https).getByTestId("provider-facet-execute").textContent,
    ).toBe("Execute");
    expect(within(https).queryByTestId("provider-facet-summon")).toBeNull();
    // A facet this build does not know shows as its raw string.
    const unknown = await card("@acme/bun-jobs-new@1.0.0~1");
    expect(
      within(unknown).getByTestId("provider-facet-teleport").textContent,
    ).toBe("teleport");
    expect(page().getByTestId("providers-api").textContent).toContain(
      "Provider API 0.1, summon facet 0.2, execute facet 0.1.",
    );
    // The readiness hint no longer speaks of summoning alone.
    expect(
      within(ecs).getByTestId("provider-readiness").getAttribute("title"),
    ).toBe("Its config is validated and its facets are built.");
  });

  it("says when nothing is configured", async () => {
    await openScreen({ "GET /providers": { body: list([]) } });
    await waitFor(() =>
      expect(page().getByText("No providers configured")).not.toBeNull(),
    );
  });

  it("reads nothing without providers.read, and is not in the nav", async () => {
    visit("/jobs/providers");
    const { calls } = renderApp({
      handlers: { "GET /providers": { body: list([provider()]) } },
    });
    await page().findByRole("navigation", { name: "Sections" }, LOADED);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(page().queryByRole("link", { name: "Providers" })).toBeNull();
    expect(calls.some((call) => call.path === "/providers")).toBe(false);
  });
});

describe("Test connection", () => {
  /** Runs Test connection on the ECS card, answered with `result`. */
  async function test(result: MockReply) {
    const { calls } = await openScreen({
      [`POST ${path(provider().id, "/validate")}`]: result,
    });
    const ecs = await card();
    fireEvent.click(
      within(ecs).getByRole("button", {
        name: "Test connection: Amazon ECS",
      }),
    );
    const found = await within(ecs).findByTestId("provider-test-result");
    return { found, calls };
  }

  it("runs the preflight and lists its checks", async () => {
    const answer: ProviderValidationDto = {
      id: provider().id,
      ok: true,
      checks: [
        { id: "credentials", status: "pass" },
        { id: "cluster", status: "warn", detail: "no spare capacity now" },
      ],
    };
    const { found, calls } = await test({ body: answer });
    expect(found.dataset.ok).toBe("true");
    expect(found.textContent).toContain("Connected, with 1 warning.");
    expect(
      within(found).getByTestId("provider-check-cluster").textContent,
    ).toContain("no spare capacity now");
    const post = calls.find((call) => call.method === "POST")!;
    expect(post.url).toContain(encodeURIComponent(provider().id));
  });

  it("says whose problem a failure is: credentials, not the platform", async () => {
    const { found } = await test({
      body: {
        id: provider().id,
        ok: false,
        checks: [],
        error: { kind: "auth", detail: "AccessDeniedException" },
      },
    });
    expect(found.dataset.ok).toBe("false");
    expect(found.textContent).toBe(
      "Credentials problem: the platform refused them. (AccessDeniedException)",
    );
  });

  it("names an invalid config's paths, and a timeout as no answer", async () => {
    expect(
      validationSummary({
        id: "x",
        ok: false,
        checks: [],
        error: { kind: "misconfigured", detail: "invalid config: region, dsn" },
      }),
    ).toBe("Configuration problem: invalid region, dsn.");
    expect(
      validationSummary({
        id: "x",
        ok: false,
        checks: [],
        error: { kind: "transient", detail: "timeout" },
      }),
    ).toBe("No answer: the preflight timed out.");
    expect(
      validationSummary({
        id: "x",
        ok: false,
        checks: [{ id: "credentials", status: "fail" }],
      }),
    ).toBe("Connection failed: 1 of 1 checks failed.");
  });

  it("is offered only for a provider with a preflight, and to a caller who may validate", async () => {
    // No preflight.
    const first = await openScreen({
      "GET /providers": { body: list([provider({ preflight: false })]) },
    });
    expect(
      within(await card()).queryByRole("button", { name: /Test connection/ }),
    ).toBeNull();
    first.unmount();
    // No providers.validate.
    const second = await openScreen({
      "GET /meta/permissions": {
        body: permissionsFixture({ "providers.read": true }),
      },
    });
    expect(
      within(await card()).queryByRole("button", { name: /Test connection/ }),
    ).toBeNull();
    second.unmount();
    // Read-only: a mutation, so never, even when named.
    await openScreen({
      "GET /meta": { body: metaFixture({ readOnly: true }) },
    });
    expect(
      within(await card()).queryByRole("button", { name: /Test connection/ }),
    ).toBeNull();
  });
});

describe("the config schema", () => {
  it("is read only when asked for, and shown as it is", async () => {
    const { calls } = await openScreen({
      [`GET ${path(provider().id, "/schema")}`]: {
        body: {
          id: provider().id,
          target: "draft-2020-12",
          schema: { type: "object", required: ["region"] },
        },
      },
    });
    const ecs = await card();
    expect(calls.some((call) => call.path.endsWith("/schema"))).toBe(false);
    fireEvent.click(within(ecs).getByRole("button", { name: "Config schema" }));
    const schema = await within(ecs).findByTestId("provider-schema");
    expect(schema.textContent).toContain("region");
  });

  it("is not offered for a provider that publishes none", async () => {
    await openScreen({
      "GET /providers": { body: list([provider({ configSchema: false })]) },
    });
    expect(
      within(await card()).queryByRole("button", { name: "Config schema" }),
    ).toBeNull();
  });
});
