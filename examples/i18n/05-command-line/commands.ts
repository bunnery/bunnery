/**
 * The `bunnery-i18n` command, run on a small app made in a temporary folder:
 * the English extracted for translators, a translation checked, a
 * pseudo-locale written, and a missing language machine-translated.
 *
 * ```bash
 * bun 05-command-line/commands.ts
 * ```
 *
 * - It reads the catalogues from the app's source, starting at the entries
 *   named and following their imports, with no TypeScript installed. A
 *   message's JSDoc becomes its note for translators.
 * - `check` exits 1 on a problem, which makes it a CI step.
 * - `translate` adds what a language lacks and records each machine
 *   translation in `<locale>.machine.json`, so `check` can tell them apart
 *   from a person's until someone edits them.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("The bunnery-i18n command");

const app = mkdtempSync(join(tmpdir(), "bunnery-i18n-example-"));
const bin = Bun.fileURLToPath(
  import.meta.resolve("@bunnery/i18n/lib/cli/main.ts"),
);

/** Runs `bunnery-i18n <args>` in the app's folder. */
function run(...args: string[]): { status: number; out: string } {
  const done = Bun.spawnSync([process.execPath, bin, ...args], { cwd: app });
  const out = `${done.stdout.toString()}${done.stderr.toString()}`.trim();
  show(`bunnery-i18n ${args.join(" ")}`, out);
  return { status: done.exitCode, out };
}

await Bun.write(
  join(app, "main.ts"),
  `import { defineMessages } from "@bunnery/i18n";

export const CART = defineMessages("cart", {
  /** The cart's heading. */
  title: "Your cart",
  /** count is how many items are in the cart. */
  items: "{count, plural, one {# item} other {# items}}",
});
`,
);

/* ------------------------------------------------------------------ */
step("extract: the English for translators");

checkEqual("it succeeds", run("extract", "main.ts").status, 0);
checkEqual(
  "en.json, flat keys",
  await Bun.file(join(app, "locales/en.json")).json(),
  {
    "cart.items": "{count, plural, one {# item} other {# items}}",
    "cart.title": "Your cart",
  },
);
checkEqual(
  "en.notes.json, from the JSDoc",
  (
    (await Bun.file(join(app, "locales/en.notes.json")).json()) as Record<
      string,
      string
    >
  )["cart.items"],
  "count is how many items are in the cart.",
);

/* ------------------------------------------------------------------ */
step("check: a translation held to the English");

await Bun.write(
  join(app, "locales/es.json"),
  JSON.stringify({ "cart.title": "Tu carrito" }),
);
const incomplete = run("check", "main.ts");
checkEqual("a missing message fails it", incomplete.status, 1);
check("and is named", incomplete.out.includes("es cart.items"), incomplete.out);

/* ------------------------------------------------------------------ */
step("pseudo: text that shows what was never translated");

run("pseudo", "--locale", "en-XA");
const pseudo = (await Bun.file(
  join(app, "locales/en-XA.json"),
).json()) as Record<string, string>;
check("accented and longer", pseudo["cart.title"] !== "Your cart", pseudo);

/* ------------------------------------------------------------------ */
step("translate: what a language lacks, by machine");

await Bun.write(
  join(app, "i18n.config.ts"),
  // The temporary folder has no node_modules, so the config names the
  // package's file; an app writes from "@bunnery/i18n/testing".
  `import { fakeTranslator } from ${JSON.stringify(import.meta.resolve("@bunnery/i18n/testing"))};

// A real app names its translator here, such as deeplTranslator().
export default { translate: fakeTranslator() };
`,
);
const translated = run(
  "translate",
  "main.ts",
  "--to",
  "es",
  "--config",
  "i18n.config.ts",
);
checkEqual("it succeeds", translated.status, 0);
checkEqual(
  "the person's message is kept, the missing one added",
  await Bun.file(join(app, "locales/es.json")).json(),
  {
    "cart.items": "es: {count, plural, one {# item} other {# items}}",
    "cart.title": "Tu carrito",
  },
);
const checked = run("check", "main.ts");
checkEqual("now whole", checked.status, 0);
check(
  "with its machine share counted",
  checked.out.includes("1 of 2 messages are machine translations"),
  checked.out,
);

rmSync(app, { recursive: true, force: true });
summary();
