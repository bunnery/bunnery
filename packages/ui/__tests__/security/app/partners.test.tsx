/**
 * The Partners screens: the clients list (each client's methods, last call
 * and state, the unreadable-secret banner, the empty state, a control
 * plane without partners, no New client without `partners:write`), a
 * client's page (its last call, its credentials on a timeline, issuing a secret through a
 * step-up and showing it once, revoking one of several with a reason,
 * registering a key, reading a certificate before registering it,
 * deleting with the id typed), the form (the API's rules refused before a
 * call, a new client's body and its secret shown once, an edit keeping its
 * credentials, a conflict), the gateway settings (saved, saved as an
 * approval, the certificate source still in use) and the signature base
 * tool (the base shown, a call that makes none).
 */
import type { MockCall, MockHandler, MockReply } from "./mockApi";
import { describe, expect, it } from "bun:test";
import { act, fireEvent, LOADED, page, setupDom, waitFor, within } from "./dom";
import { defaultRoutes, metaFixture, problem } from "./mockApi";
import { renderApp } from "./renderApp";

setupDom();

/** An Ed25519 public JWK. */
const JWK = {
  kty: "OKP",
  crv: "Ed25519",
  x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo",
} as const;

/** A day, in ms. */
const DAY = 86_400_000;

/** A partner client as the API returns it. */
function partner(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    partner: "Acme Ltd",
    active: true,
    clientAuth: {
      method: "client_secret",
      secrets: [{ keyId: "cs-1", lastUsedAt: Date.now() - DAY }],
    },
    requestSigning: {
      alg: "hmac-sha256",
      secrets: [{ keyId: "hs-1" }],
      components: ["@authority"],
    },
    tokenBinding: { mode: "dpop" },
    ipAllowlist: ["203.0.113.0/24"],
    revision: 3,
    ...over,
  };
}

/** The partners routes over `items`. */
function partnerRoutes(
  items: ReturnType<typeof partner>[],
  extra: Record<string, MockHandler | MockReply> = {},
): Record<string, MockHandler | MockReply> {
  return {
    "GET /meta": { body: metaFixture({ partners: true }) },
    "GET /partners/clients": { body: { items } },
    "GET /partners/unreadable": { body: { items: [] } },
    "GET /partners/clients/:id": (call: MockCall) => {
      const found = items.find(
        (item) =>
          call.path === `/partners/clients/${encodeURIComponent(item.id)}`,
      );
      return found === undefined ? problem(404, "not_found") : { body: found };
    },
    ...extra,
  };
}

/** A reply held back until `release` is called: the screen shows its loading shape meanwhile. */
function heldReply(reply: MockReply): {
  handler: MockHandler;
  release: () => void;
} {
  const { promise, resolve } = Promise.withResolvers<void>();
  return {
    handler: async () => {
      await promise;
      return reply;
    },
    release: () => resolve(),
  };
}

/** Types `value` into the control with test id `id`. */
function type(id: string, value: string) {
  fireEvent.change(page().getByTestId(id), { target: { value } });
}

describe("the partner clients", () => {
  it("lists each client's sign-in, signing, binding, last use and state", async () => {
    renderApp({
      path: "/partners",
      routes: partnerRoutes([
        partner("acme-orders"),
        partner("acme-billing", {
          active: false,
          partner: undefined,
          clientAuth: {
            method: "tls_client_auth",
            thumbprints: [{ keyId: "t1", thumbprint: "a".repeat(43) }],
          },
          requestSigning: { alg: "off" },
          tokenBinding: { mode: "certificate" },
        }),
      ]),
    });
    const rows = await page().findAllByTestId("partner-row", {}, LOADED);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain("acme-orders");
    expect(rows[0]!.textContent).toContain("Acme Ltd");
    expect(rows[0]!.textContent).toContain("Client secret");
    expect(rows[0]!.textContent).toContain("HMAC-SHA256 secret");
    expect(rows[0]!.textContent).toContain("A DPoP key");
    expect(rows[0]!.textContent).toContain("Active");
    expect(rows[1]!.textContent).toContain("TLS certificate");
    expect(rows[1]!.textContent).toContain("Unsigned");
    expect(rows[1]!.textContent).toContain("Not seen in the last 90 days");
    expect(rows[1]!.textContent).toContain("Off");
    expect(page().getByTestId("new-partner")).toBeTruthy();
  });

  it("shows each client's last call, and never a credential's token request in its place", async () => {
    const called = Date.UTC(2026, 11, 20, 9, 30);
    renderApp({
      path: "/partners",
      routes: partnerRoutes([
        partner("example-orders", { lastUsedAt: called }),
        // Its sign-in secret fetched a token yesterday: not a call.
        partner("example-billing"),
      ]),
    });
    const cells = await page().findAllByTestId("partner-last-call", {}, LOADED);
    expect(cells).toHaveLength(2);
    const time = cells[0]!.querySelector("time");
    expect(time?.getAttribute("datetime")).toBe(new Date(called).toISOString());
    expect(cells[0]!.textContent).toBe(new Date(called).toLocaleString());
    expect(cells[1]!.textContent).toBe("Not seen in the last 90 days");
    // The control: the credential's own last use is a date the list does not show.
    const tokenAt =
      partner("example-billing").clientAuth.secrets[0]!.lastUsedAt;
    expect(cells[1]!.textContent).not.toContain(
      new Date(tokenAt).toLocaleString(),
    );
  });

  it("names the sealed secrets that do not open, each linked to its client", async () => {
    renderApp({
      path: "/partners",
      routes: partnerRoutes([partner("acme-orders")], {
        "GET /partners/unreadable": {
          body: {
            items: [
              {
                clientId: "acme-orders",
                keyId: "hs-1",
                reason: "unknown-key",
                since: 1_000,
              },
            ],
          },
        },
      }),
    });
    const banner = await page().findByTestId("partners-unreadable", {}, LOADED);
    expect(banner.textContent).toContain("1 signing secret does not open");
    expect(banner.querySelector("a")?.getAttribute("href")).toBe(
      "/security/partners/clients/acme-orders?scope=global",
    );
  });

  it("says what comes when there is no client yet", async () => {
    renderApp({ path: "/partners", routes: partnerRoutes([]) });
    const empty = await page().findByTestId("partners-empty", {}, LOADED);
    expect(empty.textContent).toContain("No partner client yet.");
    expect(
      within(empty).getByRole("link", { name: "New client" }),
    ).toBeTruthy();
  });

  it("says what the host must add when the control plane serves no partners", async () => {
    renderApp({
      path: "/partners",
      routes: { "GET /partners/clients": problem(404, "not_found") },
    });
    const off = await page().findByTestId("partners-off", {}, LOADED);
    expect(off.querySelector("code")?.textContent).toBe("partners");
  });

  it("offers no New client without partners:write, and no section without partners:read", async () => {
    const { view } = renderApp({
      path: "/partners",
      routes: {
        ...defaultRoutes({
          permissions: {
            global: { "partners:read": true, "policy:read": true },
          },
        }),
        ...partnerRoutes([partner("acme-orders")]),
      },
    });
    await page().findAllByTestId("partner-row", {}, LOADED);
    expect(page().queryByTestId("new-partner"), "New client").toBeNull();
    view.unmount();
    renderApp({
      path: "/partners",
      routes: {
        ...defaultRoutes({
          permissions: { global: { "policy:read": true } },
        }),
        ...partnerRoutes([partner("acme-orders")]),
      },
    });
    expect(
      (await page().findByTestId("no-access", {}, LOADED)).textContent,
    ).toContain("partners:read");
  });
});

describe("a partner client's page", () => {
  it("shows its rules and each credential's state on a timeline", async () => {
    const now = Date.now();
    renderApp({
      path: "/partners/clients/acme-orders",
      routes: partnerRoutes([
        partner("acme-orders", {
          clientAuth: {
            method: "client_secret",
            secrets: [
              { keyId: "old", notAfter: now + 3 * DAY },
              { keyId: "new", notBefore: now - DAY },
              { keyId: "gone", notAfter: now - DAY },
            ],
          },
        }),
      ]),
    });
    const signIn = await page().findByTestId("partner-sign-in", {}, LOADED);
    const rows = within(signIn).getAllByTestId("partner-credential");
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Live"),
      expect.stringContaining("Live"),
      expect.stringContaining("Ended"),
    ]);
    const bars = signIn.querySelectorAll(".partner-timeline-bar");
    expect(bars).toHaveLength(3);
    expect(bars[2]!.getAttribute("data-state")).toBe("ended");
    expect(page().getByTestId("partner-detail").textContent).toContain(
      "@authority",
    );
    // An ended credential is not revoked; the two live ones are.
    expect(within(signIn).getAllByTestId("partner-revoke")).toHaveLength(2);
  });

  it("says when it last made a call, or that it was not seen", async () => {
    const called = Date.UTC(2026, 11, 20, 9, 30);
    renderApp({
      path: "/partners/clients/example-orders",
      routes: partnerRoutes([
        partner("example-orders", { lastUsedAt: called }),
        partner("example-billing"),
      ]),
    });
    const seen = await page().findByTestId(
      "partner-detail-last-call",
      {},
      LOADED,
    );
    expect(seen.textContent).toBe(new Date(called).toLocaleString());
    expect(page().getByTestId("partner-detail").textContent).toContain(
      "Last call",
    );
  });

  it("says when each credential was last used, or that it was not used", async () => {
    const used = Date.UTC(2026, 11, 22, 14, 5);
    renderApp({
      path: "/partners/clients/example-orders",
      routes: partnerRoutes([
        partner("example-orders", {
          clientAuth: {
            method: "client_secret",
            secrets: [{ keyId: "cs-1", lastUsedAt: used }],
          },
        }),
      ]),
    });
    const signIn = await page().findByTestId("partner-sign-in", {}, LOADED);
    const signing = page().getByTestId("partner-signing");
    const [usedCell] = within(signIn).getAllByTestId(
      "partner-credential-last-used",
    );
    const [unusedCell] = within(signing).getAllByTestId(
      "partner-credential-last-used",
    );
    expect(usedCell!.textContent).toBe(new Date(used).toLocaleString());
    expect(usedCell!.querySelector("time")?.getAttribute("datetime")).toBe(
      new Date(used).toISOString(),
    );
    expect(unusedCell!.textContent).toBe("Not used in the last 90 days");
    // The control: no bare dash stands for a credential not used.
    expect(page().getByTestId("partner-detail").textContent).not.toContain("—");
  });

  it("says a client with no call in the analytics was not seen", async () => {
    renderApp({
      path: "/partners/clients/example-billing",
      routes: partnerRoutes([partner("example-billing")]),
    });
    const seen = await page().findByTestId(
      "partner-detail-last-call",
      {},
      LOADED,
    );
    expect(seen.textContent).toBe("Not seen in the last 90 days");
  });

  it("names who changed it as the header does: the signed-in operator by name", async () => {
    renderApp({
      path: "/partners/clients/acme-orders",
      routes: partnerRoutes([
        // `op` is the signed-in operator `GET /operators/me` names "Operator".
        partner("acme-orders", {
          changedBy: "op",
          changeReason: "the playground's seed",
        }),
      ]),
    });
    const detail = await page().findByTestId("partner-detail", {}, LOADED);
    expect(detail.textContent).toContain("Operator: the playground's seed");
    expect(detail.textContent).not.toContain("op: the playground's seed");
  });

  it("names an operator it has no name for by their id", async () => {
    renderApp({
      path: "/partners/clients/acme-orders",
      routes: partnerRoutes([
        partner("acme-orders", { changedBy: "op-2", changeReason: "rotation" }),
      ]),
    });
    const detail = await page().findByTestId("partner-detail", {}, LOADED);
    expect(detail.textContent).toContain("op-2: rotation");
  });

  it("draws a credential with no start as certain only from today, not from the window's start", async () => {
    const now = Date.now();
    renderApp({
      path: "/partners/clients/acme-orders",
      routes: partnerRoutes([
        partner("acme-orders", {
          clientAuth: {
            method: "client_secret",
            // Registered today: the API records no start for it.
            secrets: [{ keyId: "fresh" }, { keyId: "dated", notBefore: now }],
          },
        }),
      ]),
    });
    const signIn = await page().findByTestId("partner-sign-in", {}, LOADED);
    const bars = signIn.querySelectorAll(".partner-timeline-bar");
    expect(bars).toHaveLength(2);
    // The window runs 30 days either side of today: today is x = 50.
    for (const bar of bars) {
      expect(Number(bar.getAttribute("x"))).toBeCloseTo(50, 0);
    }
    // The part before today, which nothing shows it was live in, is drawn
    // apart, faint, and only for the credential with no start.
    const before = signIn.querySelectorAll(".partner-timeline-before");
    expect(before).toHaveLength(1);
    expect(Number(before[0]!.getAttribute("x"))).toBe(0);
    expect(Number(before[0]!.getAttribute("width"))).toBeCloseTo(50, 0);
  });

  it("starts a credential's bar at its registration, solid, when the API records one", async () => {
    const now = Date.now();
    renderApp({
      path: "/partners/clients/acme-orders",
      routes: partnerRoutes([
        partner("acme-orders", {
          clientAuth: {
            method: "client_secret",
            // Registered 15 days ago: a quarter of the way into the window.
            secrets: [{ keyId: "cs-1", registeredAt: now - 15 * DAY }],
          },
        }),
      ]),
    });
    const signIn = await page().findByTestId("partner-sign-in", {}, LOADED);
    const bars = signIn.querySelectorAll(".partner-timeline-bar");
    expect(bars).toHaveLength(1);
    expect(Number(bars[0]!.getAttribute("x"))).toBeCloseTo(25, 0);
    // Its start is known: nothing is drawn faint before it.
    expect(signIn.querySelectorAll(".partner-timeline-before")).toHaveLength(0);
  });

  it("issues a secret through a step-up, with the overlap chosen, and shows it once", async () => {
    const { api } = renderApp({
      path: "/partners/clients/acme-orders",
      routes: partnerRoutes([partner("acme-orders")], {
        "POST /partners/clients/:id/secrets": {
          status: 201,
          body: {
            keyId: "cs-2",
            secret: "pcs_new-secret-value",
            use: "client",
            client: partner("acme-orders"),
          },
        },
      }),
    });
    fireEvent.click(
      await page().findByTestId("partner-issue-client", {}, LOADED),
    );
    const dialog = await page().findByRole("dialog", {}, LOADED);
    fireEvent.click(within(dialog).getByTestId("partner-dialog-submit"));
    expect(
      await within(dialog).findByText(
        "Choose how long the current ones stay live.",
        {},
        LOADED,
      ),
    ).toBeTruthy();
    expect(
      api.calls.some((call) => call.path.endsWith("/secrets")),
      "no call before the form is whole",
    ).toBe(false);
    type("partner-overlap", "7");
    type("partner-reason", "Quarterly rotation");
    fireEvent.click(within(dialog).getByTestId("partner-dialog-submit"));
    expect(
      (await page().findByTestId("secret-value", {}, LOADED)).textContent,
    ).toBe("pcs_new-secret-value");
    // Said once, not twice: the panel adds its own "shown this once".
    const said = page().getByTestId("secret-once").textContent ?? "";
    expect(said.match(/shown this once/g)).toHaveLength(1);
    const call = api.calls.find(
      (c) => c.path === "/partners/clients/acme-orders/secrets",
    )!;
    expect(call.body).toEqual({
      use: "client",
      overlapDays: 7,
      reason: "Quarterly rotation",
    });
  });

  it("revokes one of several with a reason, and refuses without one", async () => {
    const { api } = renderApp({
      path: "/partners/clients/acme-orders",
      routes: partnerRoutes(
        [
          partner("acme-orders", {
            clientAuth: {
              method: "client_secret",
              secrets: [{ keyId: "cs-1" }, { keyId: "cs-2" }],
            },
          }),
        ],
        {
          "POST /partners/clients/:id/secrets/:keyId/revoke": {
            body: partner("acme-orders"),
          },
        },
      ),
    });
    const signIn = await page().findByTestId("partner-sign-in", {}, LOADED);
    fireEvent.click(within(signIn).getAllByTestId("partner-revoke")[1]!);
    const dialog = await page().findByRole("alertdialog", {}, LOADED);
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));
    expect(
      await within(dialog).findByText(/Say why, for the audit log/, {}, LOADED),
    ).toBeTruthy();
    type("partner-confirm-reason", "Leaked in a log");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));
    await waitFor(() => {
      const call = api.calls.find((c) => c.path.endsWith("/revoke"));
      expect(call?.path).toBe(
        "/partners/clients/acme-orders/secrets/cs-2/revoke",
      );
      expect(call?.body).toEqual({ reason: "Leaked in a log" });
    });
  });

  it("registers a key as a JWK, and names the key id the API gave it", async () => {
    const keyed = partner("acme-signer", {
      clientAuth: {
        method: "private_key_jwt",
        keys: [{ keyId: "k1", jwk: JWK }],
      },
    });
    const { api } = renderApp({
      path: "/partners/clients/acme-signer",
      routes: partnerRoutes([keyed], {
        "POST /partners/clients/:id/keys": {
          status: 201,
          body: {
            ...keyed,
            clientAuth: {
              method: "private_key_jwt",
              keys: [
                { keyId: "k1", jwk: JWK, notAfter: Date.now() + DAY },
                { keyId: "thumb-2", jwk: JWK },
              ],
            },
          },
        },
      }),
    });
    fireEvent.click(
      await page().findByTestId("partner-register-assertion", {}, LOADED),
    );
    await page().findByRole("dialog", {}, LOADED);
    type("partner-pem", JSON.stringify(JWK));
    type("partner-overlap", "1");
    type("partner-reason", "New key");
    fireEvent.click(page().getByTestId("partner-dialog-submit"));
    expect(
      await page().findByText("Key thumb-2 registered", {}, LOADED),
    ).toBeTruthy();
    const call = api.calls.find((c) => c.path.endsWith("/keys"))!;
    expect(call.body).toEqual({
      use: "assertion",
      jwk: JWK,
      overlapDays: 1,
      reason: "New key",
    });
  });

  it("reads a certificate before registering it", async () => {
    const certified = partner("acme-mtls", {
      clientAuth: {
        method: "tls_client_auth",
        thumbprints: [{ keyId: "t1", thumbprint: "a".repeat(43) }],
      },
      requestSigning: { alg: "off" },
    });
    renderApp({
      path: "/partners/clients/acme-mtls",
      routes: partnerRoutes([certified], {
        "POST /partners/certificates/thumbprint": {
          body: {
            thumbprint: "b".repeat(43),
            subject: "CN=acme-mtls",
            issuer: "CN=Acme CA",
            notBefore: 0,
            notAfter: DAY * 400,
          },
        },
      }),
    });
    fireEvent.click(
      await page().findByTestId("partner-register-certificate", {}, LOADED),
    );
    await page().findByRole("dialog", {}, LOADED);
    type(
      "partner-pem",
      "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----",
    );
    fireEvent.click(page().getByTestId("partner-preview"));
    const read = await page().findByTestId("partner-certificate", {}, LOADED);
    expect(read.textContent).toContain("b".repeat(43));
    expect(read.textContent).toContain("CN=Acme CA");
  });

  it("never sends a private key, and refuses a key that is not one, before any call", async () => {
    const keyed = partner("acme-signer", {
      clientAuth: {
        method: "private_key_jwt",
        keys: [{ keyId: "k1", jwk: JWK }],
      },
    });
    const { api } = renderApp({
      path: "/partners/clients/acme-signer",
      routes: partnerRoutes([keyed], {
        "POST /partners/clients/:id/keys": { status: 201, body: keyed },
      }),
    });
    fireEvent.click(
      await page().findByTestId("partner-register-assertion", {}, LOADED),
    );
    const dialog = await page().findByRole("dialog", {}, LOADED);
    type("partner-overlap", "1");
    type("partner-reason", "New key");
    const refused = async (pasted: string, message: string) => {
      type("partner-pem", pasted);
      fireEvent.click(within(dialog).getByTestId("partner-dialog-submit"));
      expect(
        await within(dialog).findByText(message, {}, LOADED),
        pasted,
      ).toBeTruthy();
    };
    const privately = "That is a private key, and it was not sent.";
    // RFC 8037's published example private key.
    await refused(
      JSON.stringify({
        ...JWK,
        d: "nWGxne_9WmC6hEr0kuwsxERJxWl7MmkZcDusAxyuf2A",
      }),
      privately,
    );
    await refused(
      "-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIA==\n-----END PRIVATE KEY-----",
      privately,
    );
    await refused(
      "not a key",
      "An Ed25519 public key, as a JWK or a PUBLIC KEY PEM.",
    );
    expect(
      api.calls.some((c) => c.path.endsWith("/keys")),
      "nothing was sent",
    ).toBe(false);
  });

  it("reads no certificate that is not one, and names a certificate's own key id", async () => {
    const certified = partner("acme-mtls", {
      clientAuth: {
        method: "tls_client_auth",
        thumbprints: [{ keyId: "t1", thumbprint: "a".repeat(43) }],
      },
      requestSigning: { alg: "off" },
    });
    const { api } = renderApp({
      path: "/partners/clients/acme-mtls",
      routes: partnerRoutes([certified]),
    });
    fireEvent.click(
      await page().findByTestId("partner-register-certificate", {}, LOADED),
    );
    const dialog = await page().findByRole("dialog", {}, LOADED);
    expect(dialog.textContent).toContain(
      "Left empty, the certificate's thumbprint.",
    );
    expect(dialog.textContent).not.toContain("RFC 7638");
    type(
      "partner-pem",
      "-----BEGIN EC PRIVATE KEY-----\nMHcCAQEE\n-----END EC PRIVATE KEY-----",
    );
    fireEvent.click(within(dialog).getByTestId("partner-preview"));
    expect(
      await within(dialog).findByText(
        "That is a private key, and it was not sent.",
        {},
        LOADED,
      ),
    ).toBeTruthy();
    type("partner-pem", "MIIBszCCAVmgAwIBAgIU");
    expect(
      await within(dialog).findByText(
        "A certificate, as a CERTIFICATE PEM.",
        {},
        LOADED,
      ),
    ).toBeTruthy();
    expect(
      api.calls.some((c) => c.path.includes("/certificates")),
      "nothing was sent",
    ).toBe(false);
  });

  it("shows the page's shape while the client loads, its header already in place", async () => {
    const held = heldReply({ body: partner("acme-orders") });
    renderApp({
      path: "/partners/clients/acme-orders",
      routes: partnerRoutes([], { "GET /partners/clients/:id": held.handler }),
    });
    const skeleton = await page().findByTestId(
      "partner-detail-skeleton",
      {},
      LOADED,
    );
    expect(skeleton.getAttribute("role")).toBe("status");
    expect(skeleton.getAttribute("aria-label")).toBe(
      "Loading the partner client",
    );
    expect(skeleton.querySelectorAll(".partner-skeleton-card")).toHaveLength(2);
    expect(page().getByRole("heading", { level: 1 }).textContent).toBe(
      "acme-orders",
    );
    held.release();
    expect(
      await page().findByTestId("partner-sign-in", {}, LOADED),
    ).toBeTruthy();
    expect(page().queryByTestId("partner-detail-skeleton")).toBeNull();
  });

  it("deletes once its id is typed, with a reason in the query", async () => {
    const { api } = renderApp({
      path: "/partners/clients/acme-orders",
      routes: partnerRoutes([partner("acme-orders")], {
        "DELETE /partners/clients/:id": { status: 204 },
      }),
    });
    fireEvent.click(await page().findByTestId("partner-remove", {}, LOADED));
    const dialog = await page().findByRole("alertdialog", {}, LOADED);
    type("partner-confirm-reason", "Contract ended");
    const confirm = within(dialog).getByRole("textbox", { name: /Client id/ });
    fireEvent.change(confirm, { target: { value: "acme-orders" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      const call = api.calls.find((c) => c.method === "DELETE");
      expect(call?.query.get("revision")).toBe("3");
      expect(call?.query.get("reason")).toBe("Contract ended");
    });
  });
});

describe("the client form", () => {
  it("refuses what the API refuses before any call", async () => {
    const { api } = renderApp({
      path: "/partners/new",
      routes: partnerRoutes([]),
    });
    await page().findByTestId("partner-form", {}, LOADED);
    type("partner-id", "has space");
    type("partner-method", "tls_client_auth");
    type("partner-thumbprint", "short");
    type("partner-binding", "certificate");
    type("partner-alg", "ed25519");
    type("partner-signing-jwk", JSON.stringify({ ...JWK, d: "private" }));
    type("partner-components", "@signature-params");
    type("partner-allowlist", "203.0.113.0/24\n0.0.0.0/0");
    fireEvent.click(page().getByTestId("partner-save"));
    const text = (await page().findByTestId("partner-form", {}, LOADED))
      .textContent;
    expect(text).toContain("1 to 256 printable characters, with no spaces.");
    expect(text).toContain("43 base64url characters");
    expect(text).toContain("This holds a private key (d)");
    expect(text).toContain("never @signature-params");
    expect(text).toContain("Line 2: leave the list empty");
    expect(text).toContain("Say why, for the audit log");
    // Binding to the certificate is allowed with the certificate method.
    expect(text).not.toContain("Binding tokens to the certificate needs");
    expect(api.calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("makes a client, its secret made on save and shown once", async () => {
    const { api } = renderApp({
      path: "/partners/new",
      routes: partnerRoutes([], {
        "PUT /partners/clients/:id": {
          status: 201,
          body: {
            client: partner("acme-orders"),
            issued: [
              { keyId: "cs-1", secret: "pcs_made-on-save", use: "client" },
            ],
          },
        },
      }),
    });
    await page().findByTestId("partner-form", {}, LOADED);
    type("partner-id", "acme-orders");
    type("partner-partner", "Acme Ltd");
    type("partner-method", "client_secret");
    type("partner-binding", "dpop");
    type("partner-allowlist", "203.0.113.0/24\n\n2001:db8::/32");
    type("partner-form-reason", "Onboarding");
    fireEvent.click(page().getByTestId("partner-save"));
    expect(
      (await page().findByTestId("secret-value", {}, LOADED)).textContent,
    ).toBe("pcs_made-on-save");
    const call = api.calls.find((c) => c.method === "PUT")!;
    expect(call.path).toBe("/partners/clients/acme-orders");
    expect(call.body).toEqual({
      client: {
        partner: "Acme Ltd",
        active: true,
        clientAuth: { method: "client_secret" },
        requestSigning: { alg: "off" },
        tokenBinding: { mode: "dpop" },
        ipAllowlist: ["203.0.113.0/24", "2001:db8::/32"],
      },
      revision: null,
      reason: "Onboarding",
    });
  });

  it("keeps an edited client's credentials, and shows a conflict with a reload", async () => {
    const keyed = partner("acme-signer", {
      clientAuth: {
        method: "private_key_jwt",
        keys: [{ keyId: "k1", jwk: JWK, notAfter: 5 * DAY, lastUsedAt: 9 }],
      },
      requestSigning: { alg: "off" },
      tokenBinding: { mode: "dpop", since: 77 },
    });
    const { api } = renderApp({
      path: "/partners/clients/acme-signer/edit",
      routes: partnerRoutes([keyed], {
        "PUT /partners/clients/:id": problem(409, "conflict"),
      }),
    });
    await page().findByTestId("partner-id", {}, LOADED);
    expect(page().getByTestId("partner-form").textContent).toContain(
      "Its 1 current credential is kept.",
    );
    type("partner-form-reason", "Tighten the allowlist");
    fireEvent.click(page().getByTestId("partner-save"));
    expect(
      await page().findByTestId("partner-conflict", {}, LOADED),
    ).toBeTruthy();
    const call = api.calls.find((c) => c.method === "PUT")!;
    expect(call.body).toMatchObject({
      client: {
        clientAuth: {
          method: "private_key_jwt",
          keys: [{ keyId: "k1", jwk: JWK, notAfter: 5 * DAY }],
        },
        tokenBinding: { mode: "dpop", since: 77 },
      },
      revision: 3,
    });
  });
});

describe("the client form, loading", () => {
  it("shows the form's shape while the client loads, and says what could not be read", async () => {
    const held = heldReply(problem(503, "unavailable"));
    renderApp({
      path: "/partners/clients/acme-orders/edit",
      routes: partnerRoutes([], { "GET /partners/clients/:id": held.handler }),
    });
    const skeleton = await page().findByTestId(
      "partner-form-skeleton",
      {},
      LOADED,
    );
    expect(skeleton.getAttribute("aria-label")).toBe("Loading the client form");
    expect(
      skeleton.querySelectorAll(".partner-skeleton-card").length,
    ).toBeGreaterThan(0);
    held.release();
    expect(
      await page().findByText(
        "The partner client could not be read",
        {},
        LOADED,
      ),
    ).toBeTruthy();
    expect(page().queryByText("Loading the client form")).toBeNull();
  });
});

describe("the gateway settings", () => {
  /** The settings as the API returns them. */
  const settings = {
    publicOrigin: "https://api.example.com",
    proxies: ["10.0.0.0/8"],
    floor: "always",
    certificate: { from: "envoy" },
    revision: 4,
  };

  it("shows the form's shape while the settings load", async () => {
    const held = heldReply({ body: settings });
    renderApp({
      path: "/partners/settings",
      routes: partnerRoutes([], { "GET /partners/settings": held.handler }),
    });
    const skeleton = await page().findByTestId(
      "partner-settings-skeleton",
      {},
      LOADED,
    );
    expect(skeleton.getAttribute("aria-label")).toBe(
      "Loading the gateway settings",
    );
    held.release();
    expect(
      await page().findByTestId("partner-origin", {}, LOADED),
    ).toBeTruthy();
    expect(page().queryByTestId("partner-settings-skeleton")).toBeNull();
  });

  it("saves at the revision read", async () => {
    const { api } = renderApp({
      path: "/partners/settings",
      routes: partnerRoutes([], {
        "GET /partners/settings": { body: settings },
        "PUT /partners/settings": { body: settings },
      }),
    });
    await page().findByTestId("partner-origin", {}, LOADED);
    type("partner-origin", "https://api.example.com/path");
    type("partner-settings-reason", "Moved");
    fireEvent.click(page().getByTestId("partner-settings-save"));
    expect(
      await page().findByText(/An origin such as/, {}, LOADED),
    ).toBeTruthy();
    expect(api.calls.some((c) => c.method === "PUT")).toBe(false);
    type("partner-origin", "https://partners.example.com");
    fireEvent.click(page().getByTestId("partner-settings-save"));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({
        settings: {
          publicOrigin: "https://partners.example.com",
          proxies: ["10.0.0.0/8"],
          floor: "always",
          certificate: { from: "envoy" },
        },
        revision: 4,
        reason: "Moved",
      }),
    );
  });

  it("shows an approval under two-person approvals, and names the clients a removed source strands", async () => {
    let answer: MockReply = { status: 202, body: { id: "apr-9" } };
    renderApp({
      path: "/partners/settings",
      routes: partnerRoutes([], {
        "GET /partners/settings": { body: settings },
        "PUT /partners/settings": () => answer,
      }),
    });
    await page().findByTestId("partner-origin", {}, LOADED);
    type("partner-settings-reason", "Review");
    fireEvent.click(page().getByTestId("partner-settings-save"));
    const approval = await page().findByTestId(
      "partner-settings-approval",
      {},
      LOADED,
    );
    expect(approval.querySelector("a")?.getAttribute("href")).toBe(
      "/security/approvals/apr-9?scope=global",
    );
    answer = problem(409, "partner_certificate_source_in_use", {
      clients: ["acme-mtls", "acme-edge"],
    });
    type("partner-source", "none");
    fireEvent.click(page().getByTestId("partner-settings-save"));
    expect(
      (await page().findByTestId("partner-settings-in-use", {}, LOADED))
        .textContent,
    ).toContain("acme-mtls, acme-edge");
  });
});

describe("the signature base tool", () => {
  it("shows the base the gateway builds, and why a call makes none", async () => {
    let answer: MockReply = {
      body: {
        ok: true,
        base: '"@method": POST\n"@signature-params": ("@method")',
        label: "sig1",
        components: ["@method"],
      },
    };
    const { api } = renderApp({
      path: "/partners/signature-base",
      routes: partnerRoutes([], {
        "POST /partners/signature-base": () => answer,
      }),
    });
    await page().findByTestId("partner-tool", {}, LOADED);
    type("partner-tool-url", "https://api.example.com/orders");
    type("partner-tool-headers", "Signature: sig1=:aGk=:");
    fireEvent.click(page().getByTestId("partner-tool-submit"));
    expect(
      await page().findByText("Add the Signature-Input header.", {}, LOADED),
    ).toBeTruthy();
    type(
      "partner-tool-headers",
      'Signature-Input: sig1=("@method");created=1\nSignature: sig1=:aGk=:',
    );
    fireEvent.click(page().getByTestId("partner-tool-submit"));
    expect(
      (await page().findByTestId("partner-tool-base", {}, LOADED)).textContent,
    ).toContain('"@method": POST');
    expect(
      api.calls.find((c) => c.path === "/partners/signature-base")?.body,
    ).toEqual({
      method: "POST",
      url: "https://api.example.com/orders",
      headers: {
        "signature-input": 'sig1=("@method");created=1',
        signature: "sig1=:aGk=:",
      },
    });
    answer = { body: { ok: false, error: "no signature labelled sig2" } };
    type("partner-tool-label", "sig2");
    await act(async () => {
      fireEvent.click(page().getByTestId("partner-tool-submit"));
    });
    expect(
      (await page().findByTestId("partner-tool-error", {}, LOADED)).textContent,
    ).toContain("no signature labelled sig2");
  });
});
