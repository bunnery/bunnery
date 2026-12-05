/** Colours code and finds the types in it. All of it happens at build time. */
import { createCssVariablesTheme, createHighlighter } from "shiki";
import type { DecorationItem } from "shiki";
import { createTwoslasher } from "twoslash";
import ts from "typescript";

const theme = createCssVariablesTheme({ variablePrefix: "--code-" });
let loading: ReturnType<typeof load> | undefined;
const load = () =>
  createHighlighter({
    themes: [theme],
    // The pages' languages, and the ones the READMEs' reference pages use.
    langs: [
      "ts",
      "tsx",
      "js",
      "sh",
      "json",
      "jsonc",
      "html",
      "css",
      "sql",
      "toml",
      "yaml",
      "ini",
    ],
  });

/** One TypeScript environment for the whole site: one per block is many times slower. */
let twoslasher: ReturnType<typeof createTwoslasher> | undefined;
let hovers = 0;

/** Marks each name in a block, with its type in a tip that CSS alone opens. */
function types(source: string): DecorationItem[] {
  twoslasher ??= createTwoslasher({
    vfsRoot: import.meta.dir,
    compilerOptions: {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.Preserve,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      customConditions: ["@kingsleyweb/source"],
      types: ["bun"],
    },
  });
  return twoslasher(source, "ts").nodes.flatMap((node) => {
    // Types only: our code comments still name plans. An alias only repeats its name.
    if (node.type !== "hover" || node.text.startsWith("(alias)")) return [];
    const id = `type-${hovers++}`;
    return {
      start: node.start,
      end: node.start + node.length,
      properties: { class: "type", tabindex: "0", "aria-describedby": id },
      transform(element) {
        element.children.push({
          type: "element",
          tagName: "span",
          properties: { class: "tip", role: "tooltip", id },
          children: [
            { type: "text", value: node.text.replace(/^\(\w+\) /, "") },
          ],
        });
        return element;
      },
    };
  });
}

/**
 * Makes `<pre>` for one block at a time. An unknown language is an error, so a
 * typo cannot lose the colours.
 */
export async function painter() {
  const highlighter = await (loading ??= load());
  return (source: string, lang: string, withTypes = false) =>
    highlighter
      .codeToHtml(source, {
        lang,
        theme: theme.name!,
        decorations: withTypes ? types(source) : [],
      })
      .replace(/ class="shiki[^>]*(?= tabindex)/, "")
      .replaceAll(' style="color:var(--code-foreground)"', "");
}
