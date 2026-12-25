/**
 * The sign-in pages in a host's own React app, bundled by the host.
 *
 * ```bash
 * bun auth/03-embed/bundle.ts
 * ```
 *
 * `@bunnery/ui/auth/embed` is TSX source that a React 19 app bundles with
 * its own React. This example bundles three host pages with `Bun.build`, as
 * a host's build would, and reads what they carry:
 *
 * - **One page** (`<AuthUiProvider>` with `<SignInForm>`): its own code,
 *   and none of the other pages'.
 * - **The same page with `captcha`**: @bunnery/security's widgets arrive
 *   only in chunks of their own, loaded when a form needs a token; without
 *   the prop, none of them is in the bundle.
 * - **Every page** (`<AuthUi>`), the control: the other pages' code is
 *   there.
 *
 * Neither imports a stylesheet: the host links `@bunnery/ui/auth/mount.css`.
 */
import { join } from "node:path";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("The sign-in pages, bundled by the host");

/** The text of every file a host page's build writes, and the entry's size. */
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
      kind: output.kind,
      path: output.path,
      text: await output.text(),
    })),
  );
  const entry = files.find((file) => file.kind === "entry-point")!;
  return {
    entry: entry.text,
    chunks: files.filter((file) => file.kind === "chunk"),
    css: files.filter((file) => file.path.endsWith(".css")),
  };
}

/**
 * Code only the other pages hold: the sessions page's device names, the
 * security page's passkey registration. (Every route's name is in the
 * typed client's route table, which the provider brings, so a call's path
 * would not tell the pages apart.)
 */
const OTHERS = ["Samsung Internet", "credentials.create"];
/** The scripts of the hosted CAPTCHA widgets. */
const WIDGETS = ["js.hcaptcha.com/1/api.js", "/recaptcha/api.js"];

/* ------------------------------------------------------------------ */
step("One sign-in page in the host's layout");
const one = await bundle("sign-in-only.tsx");
show("entry", `${(one.entry.length / 1024).toFixed(1)} KiB`);
const everything = (built: typeof one) =>
  built.entry + built.chunks.map((chunk) => chunk.text).join("");
check(
  "it signs in with a passkey",
  everything(one).includes("credentials.get"),
);
for (const other of OTHERS) {
  check(`and holds none of ${other}`, !everything(one).includes(other));
}
for (const widget of WIDGETS) {
  check(`no CAPTCHA widget (${widget})`, !everything(one).includes(widget));
}
checkEqual("no stylesheet", one.css.length, 0);

/* ------------------------------------------------------------------ */
step("The same page with the captcha prop");
const guarded = await bundle("with-captcha.tsx");
for (const widget of WIDGETS) {
  check(
    `${widget} only in a lazy chunk`,
    !guarded.entry.includes(widget) &&
      guarded.chunks.some((chunk) => chunk.text.includes(widget)),
  );
}

/* ------------------------------------------------------------------ */
step("Control: every page brings every page's code");
const whole = await bundle("whole.tsx");
for (const other of OTHERS) {
  check(`<AuthUi> holds ${other}`, everything(whole).includes(other));
}
check(
  "and is larger than the one page",
  everything(whole).length > everything(one).length,
);

summary();
