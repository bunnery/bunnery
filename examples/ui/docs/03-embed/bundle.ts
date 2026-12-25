/**
 * The docs viewer's screens in a host's own React app, bundled by the host.
 *
 * ```bash
 * bun docs/03-embed/bundle.ts
 * ```
 *
 * `@bunnery/ui/docs/embed` is TSX source that a React 19 app bundles with
 * its own React and TanStack Query, both optional peers of @bunnery/ui that
 * these entries alone need. Its types are declarations shipped beside the
 * source, so the host's `tsconfig.json` needs nothing for it: no `*.css`
 * module declaration, no `allowImportingTsExtensions`. This example bundles
 * two host pages with `Bun.build`, as a host's build would:
 *
 * - **The HTTP reference** (`helpers/reference.tsx`): `<HttpReference>` in
 *   the host's `<QueryClientProvider>` and `<RouterProvider>`. The entry
 *   imports the screens' stylesheets, so the bundle carries them.
 * - **The client alone** (`helpers/client-only.tsx`), the control: the
 *   `/docs/embed/client` subpath brings neither the screens nor their CSS.
 *
 * Neither page carries server code.
 */
import { join } from "node:path";
import { check, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("The docs viewer's screens, bundled by the host");

/** Every file a host page's build writes: its scripts and stylesheets. */
async function bundle(page: string) {
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, "helpers", page)],
    target: "browser",
    splitting: true,
    minify: true,
  });
  if (!result.success) throw new AggregateError(result.logs, `${page} failed`);
  const files = await Promise.all(
    result.outputs.map(async (output) => ({
      path: output.path,
      text: await output.text(),
    })),
  );
  const css = files.filter((file) => file.path.endsWith(".css"));
  return {
    js: files
      .filter((file) => file.path.endsWith(".js"))
      .map((file) => file.text)
      .join(""),
    css: css.map((file) => file.text).join(""),
    stylesheets: css.length,
  };
}

/** What would mean server code reached a host's page. */
const SERVER = ['"node:', "Bun.serve", "docsUi("];

/* ------------------------------------------------------------------ */
step("The HTTP reference in the host's layout");
const reference = await bundle("reference.tsx");
show("scripts", `${(reference.js.length / 1024).toFixed(1)} KiB`);
show("stylesheets", `${(reference.css.length / 1024).toFixed(1)} KiB`);
check("it renders the HTTP reference", reference.js.includes("http-info"));
check(
  "its stylesheets come with it (the HTTP, WebSocket and schema screens')",
  reference.stylesheets > 0 &&
    reference.css.includes(".http-docs-layout") &&
    reference.css.includes(".ws-docs"),
);
for (const marker of SERVER) {
  check(`no server code (${marker})`, !reference.js.includes(marker));
}

/* ------------------------------------------------------------------ */
step("Control: the client subpath alone");
const client = await bundle("client-only.tsx");
show("scripts", `${(client.js.length / 1024).toFixed(1)} KiB`);
check("no screen", !client.js.includes("http-info"));
check("no stylesheet", client.stylesheets === 0);
check(
  "and a fraction of the reference's size",
  client.js.length * 10 < reference.js.length,
);

summary();
