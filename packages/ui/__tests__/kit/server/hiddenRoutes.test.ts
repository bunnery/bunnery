/**
 * A UI's routes are its own, not the host app's API: mounted in an app that
 * documents itself with bun-common's `generateOpenApi()`, none of the shell,
 * the bundle, the mount aliases or a UI's extra routes (the docs viewer's
 * `/document.json`) appears in the document, for each of the three UIs.
 * `createUiRouter` marks every route `.describe({ hidden: true })`, as
 * bun-common's `docsRouter` does (issue #1053).
 *
 * Negative control: the same paths on a plain sub-router mounted the same way
 * are listed, so the check sees a mounted route when one is not hidden.
 */
import { BunHttpAdapter, BunRouter } from "@kingsleyweb/bun-common";
import { generateOpenApi } from "@kingsleyweb/bun-common/lib/docs";
import { describe, expect, it } from "bun:test";
import { docsUi } from "../../../lib/docs";
import { jobsUi } from "../../../lib/jobs";
import { securityUi } from "../../../lib/security";

const INFO = { title: "API", version: "1.0.0" };

/** An app with one route of its own, documented as `generateOpenApi()` does. */
function app(): BunHttpAdapter {
  const adapter = new BunHttpAdapter();
  adapter.get("/todos", (_req, res) => res.json([]));
  return adapter;
}

/** The paths of `adapter`'s generated document. */
function paths(adapter: BunHttpAdapter): string[] {
  return Object.keys(generateOpenApi(adapter, INFO).document.paths ?? {});
}

describe("a UI mounted in a documented app", () => {
  it.each([
    [
      "docsUi",
      (adapter: BunHttpAdapter) =>
        docsUi({
          document: () => generateOpenApi(adapter, INFO).document,
          basePath: "/docs",
        }),
    ],
    ["jobsUi", () => jobsUi({ apiUrl: "/jobs-api", basePath: "/jobs" })],
    [
      "securityUi",
      () => securityUi({ apiUrl: "/security-api", basePath: "/security" }),
    ],
  ] as const)(
    "%s's routes stay out of the app's document",
    async (_name, make) => {
      const adapter = app();
      const ui = make(adapter);
      adapter.use(ui.basePath, ui.router);
      // The UI is really mounted: its shell answers, and its assets path is its own 404.
      expect((await adapter.fetch(`${ui.basePath}/`)).status).not.toBe(404);
      expect((await adapter.fetch(`${ui.basePath}/assets`)).status).toBe(404);
      expect(paths(adapter)).toEqual(["/todos"]);
    },
  );

  it("negative control: the same paths on a plain sub-router are listed", () => {
    const adapter = app();
    const plain = new BunRouter();
    for (const path of ["/assets/:file", "/mount.js", "/document.json", "/"])
      plain.get(path, (_req, res) => res.send("x"));
    adapter.use("/docs", plain);
    expect(paths(adapter)).toEqual(
      expect.arrayContaining([
        "/todos",
        "/docs/assets/{file}",
        "/docs/mount.js",
        "/docs/document.json",
      ]),
    );
  });
});
