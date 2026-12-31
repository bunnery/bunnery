/** Turns one MDX page into HTML, and holds it to the rules that keep pages portable. */
import { evaluate } from "@mdx-js/mdx";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { Children, isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as runtime from "react/jsx-runtime";
import remarkGfm from "remark-gfm";
import { render as drawDiagram } from "pele";
import { painter } from "./code";

/** A node of either syntax tree: Markdown's or HTML's. */
interface Node {
  type: string;
  name?: string | null;
  tagName?: string;
  value?: string;
  position?: { start: { line: number } };
  properties?: Record<string, unknown>;
  attributes?: { type: string; name?: string; value?: unknown }[];
  data?: { meta?: string };
  children?: Node[];
}

/** Where a page's pictures are: `/x.webp` is `public/x.webp`. */
const PUBLIC = join(import.meta.dir, "..", "public");

/**
 * A WebP picture's width and height, read from its header (the VP8, VP8L
 * and VP8X forms); `undefined` for anything else.
 */
export function webpSize(
  bytes: Uint8Array,
): { width: number; height: number } | undefined {
  const text = (from: number, to: number) =>
    String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length < 30 || text(0, 4) !== "RIFF" || text(8, 12) !== "WEBP")
    return undefined;
  const at = (i: number) => bytes[i];
  const chunk = text(12, 16);
  if (chunk === "VP8 ")
    return {
      width: (at(26) | (at(27) << 8)) & 0x3fff,
      height: (at(28) | (at(29) << 8)) & 0x3fff,
    };
  if (chunk === "VP8L") {
    const bits = at(21) | (at(22) << 8) | (at(23) << 16) | (at(24) << 24);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >>> 14) & 0x3fff) + 1,
    };
  }
  if (chunk === "VP8X")
    return {
      width: (at(24) | (at(25) << 8) | (at(26) << 16)) + 1,
      height: (at(27) | (at(28) << 8) | (at(29) << 16)) + 1,
    };
  return undefined;
}

/** Gives a picture of this site its size, so the page does not jump as it loads. */
function sizePicture(image: Node) {
  const src = image.properties?.src;
  if (typeof src !== "string" || !src.startsWith("/")) return;
  const file = join(PUBLIC, src);
  if (!existsSync(file)) return;
  const size = webpSize(readFileSync(file));
  if (size === undefined) return;
  image.properties = {
    ...image.properties,
    ...size,
    loading: "lazy",
    decoding: "async",
  };
}

/** One heading, for "On this page". */
export interface Heading {
  id: string;
  text: string;
}

/** A page's own text, rendered. */
export interface Rendered {
  html: string;
  headings: Heading[];
}

const COMPONENTS = ["Tabs", "Tab", "Note"];

const textOf = (node: Node): string =>
  node.value ?? (node.children ?? []).map(textOf).join("");

/** A component call in the tree, whose attributes are all plain text. */
const element = (name: string, props: Record<string, string>): Node => ({
  type: "mdxJsxFlowElement",
  name,
  attributes: Object.entries(props).map(([key, value]) => ({
    type: "mdxJsxAttribute",
    name: key,
    value,
  })),
  children: [],
});

/** A page is Markdown and three components. Anything else would tie it to this generator. */
function onlyPortable() {
  return (tree: Node) => {
    const walk = (node: Node) => {
      const at = `line ${node.position?.start.line ?? "?"}`;
      if (/^mdxjsEsm$|Expression$/.test(node.type))
        throw new Error(`${at}: a page has no import, export or {expression}`);
      if (node.type.startsWith("mdxJsx")) {
        if (!COMPONENTS.includes(node.name ?? ""))
          throw new Error(
            `${at}: <${node.name ?? ""}> is not one of ${COMPONENTS.join(", ")}`,
          );
        if (node.attributes?.some(({ value }) => typeof value !== "string"))
          throw new Error(`${at}: <${node.name}> takes only "quoted text"`);
      }
      node.children?.forEach(walk);
    };
    walk(tree);
  };
}

/**
 * Heading ids, as GitHub makes them, so a link works in both places. Like
 * GitHub, it trims nothing: "A container: `{ kind }`" ends in a hyphen.
 */
export function slugger() {
  const seen = new Map<string, number>();
  return (text: string) => {
    const slug = text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replaceAll(" ", "-");
    const times = seen.get(slug) ?? 0;
    seen.set(slug, times + 1);
    return times === 0 ? slug : `${slug}-${times}`;
  };
}

/** Headings, code, diagrams and links to pages that are not written yet. */
function rendering(
  headings: Heading[],
  planned: ReadonlySet<string>,
  highlight: Awaited<ReturnType<typeof painter>>,
) {
  const slug = slugger();
  let drawings = 0;
  const block = (code: Node): Node => {
    const name = (code.properties?.className as string[] | undefined)?.[0];
    const lang = name?.replace("language-", "") ?? "text";
    const meta = code.data?.meta ?? "";
    const source = textOf(code).trimEnd();
    if (lang === "mermaid") {
      const draw = (maxWidth?: number) =>
        drawDiagram(source, {
          idPrefix: `drawing-${drawings++}-`,
          fontFamily: "Bricolage Grotesque Variable",
          maxWidth,
        }).svg;
      return element("Diagram", { wide: draw(), narrow: draw(330) });
    }
    return element("Code", {
      html: highlight(source, lang, /\btwoslash\b/.test(meta)),
      title: /\btitle="([^"]+)"/.exec(meta)?.[1] ?? "",
      lang,
    });
  };
  return () => (tree: Node) => {
    const walk = (node: Node) => {
      node.children?.forEach((child, index) => {
        const code = child.tagName === "pre" ? child.children?.[0] : undefined;
        if (code?.tagName === "code") {
          node.children![index] = block(code);
          return;
        }
        if (/^h[2-4]$/.test(child.tagName ?? "")) {
          const text = textOf(child);
          const id = slug(text);
          child.properties = { ...child.properties, id };
          if (child.tagName === "h2") headings.push({ id, text });
          // "1. Make a project" is a step: its number gets a style of its own.
          const step = /^(\d+)\. /.exec(child.children?.[0]?.value ?? "");
          if (step) {
            const [, number] = step;
            child.children![0].value = child.children![0].value!.slice(
              step[0].length,
            );
            child.properties.className = ["step"];
            child.children!.unshift({
              type: "element",
              tagName: "span",
              children: [
                { type: "text", value: number },
                {
                  type: "element",
                  tagName: "i",
                  children: [{ type: "text", value: ". " }],
                },
              ],
            });
          }
        }
        if (child.tagName === "img") sizePicture(child);
        if (planned.has(String(child.properties?.href).replace(/#.*/, ""))) {
          child.tagName = "span";
          child.properties = {};
          child.children!.push({ type: "text", value: " (being written)" });
        }
        walk(child);
      });
    };
    walk(tree);
  };
}

const RESULT = "You should see";

/** A file, a terminal, or what the terminal should show. */
function Code(props: { html: string; title: string; lang: string }) {
  const kind =
    props.title === RESULT ? "result" : props.lang === "sh" ? "terminal" : "";
  return (
    <figure className={`code ${kind}`.trim()}>
      <figcaption>
        {/* Plain text with no title, such as commands typed in an agent's chat, needs no label. */}
        <span>{props.title || (props.lang === "text" ? "" : props.lang)}</span>
        {kind !== "result" && (
          <button
            type="button"
            data-copy=""
            aria-live="polite"
          >
            Copy
          </button>
        )}
      </figcaption>
      <div dangerouslySetInnerHTML={{ __html: props.html }} />
    </figure>
  );
}

/** Drawn twice, at build time: for a wide screen, and for a phone. */
const Diagram = ({ wide, narrow }: { wide: string; narrow: string }) => (
  <>
    <div
      className="diagram wide"
      dangerouslySetInnerHTML={{ __html: wide }}
    />
    {/* A drawing wider than a phone scrolls in its box rather than shrink
        past reading; the box takes focus so a keyboard can scroll it. */}
    <div
      className="diagram narrow"
      tabIndex={0}
      dangerouslySetInnerHTML={{ __html: narrow }}
    />
  </>
);

interface TabProps {
  title: string;
  children?: ReactNode;
}

const Tab = ({ title, children }: TabProps) => (
  <section
    className="tab"
    aria-label={title}
  >
    <p className="tab-title">{title}</p>
    {children}
  </section>
);

/** Every tab's text is in the page. The script turns the sections into tabs. */
function Tabs({ children }: { children?: ReactNode }) {
  const titles = Children.toArray(children).flatMap((child) =>
    isValidElement<TabProps>(child) ? [child.props.title] : [],
  );
  return (
    <div className="tabs">
      <div
        className="tablist"
        role="tablist"
        aria-label="Choose your setup"
      >
        {titles.map((title, index) => (
          <button
            key={title}
            type="button"
            role="tab"
            aria-selected={index === 0}
            tabIndex={index === 0 ? 0 : -1}
          >
            {title}
          </button>
        ))}
      </div>
      {children}
    </div>
  );
}

const Note = ({ children }: { children?: ReactNode }) => (
  <aside className="note">{children}</aside>
);

/** A table whose cells carry their column's name, so a phone can show rows as cards. */
function labelled() {
  return (tree: Node) => {
    const all = (node: Node, tag: string): Node[] =>
      (node.children ?? []).flatMap((child) =>
        child.tagName === tag ? [child] : all(child, tag),
      );
    for (const table of all(tree, "table")) {
      const names = all(table, "th").map(textOf);
      const roles = { thead: "rowgroup", tbody: "rowgroup", tr: "row" };
      for (const [tag, role] of Object.entries(roles))
        for (const part of all(table, tag))
          part.properties = { ...part.properties, role };
      for (const th of all(table, "th"))
        th.properties = { ...th.properties, role: "columnheader" };
      for (const row of all(table, "tr"))
        all(row, "td").forEach((cell, index) => {
          cell.properties = {
            ...cell.properties,
            role: "cell",
            "data-label": names[index],
          };
          // One child, so that a phone can put it beside the label.
          cell.children = [
            {
              type: "element",
              tagName: "div",
              properties: {},
              children: cell.children,
            },
          ];
        });
      table.properties = { ...table.properties, role: "table" };
    }
  };
}

/**
 * Renders a page's text. `planned` holds the addresses that are not written
 * yet. `format: "md"` reads plain Markdown, such as a README's section, where
 * `<` and `{` are text rather than a component or an expression.
 */
export async function renderMarkdown(
  source: string,
  planned: ReadonlySet<string> = new Set(),
  format: "mdx" | "md" = "mdx",
): Promise<Rendered> {
  const headings: Heading[] = [];
  const highlight = await painter();
  const { default: Content } = await evaluate(source, {
    ...runtime,
    format,
    remarkPlugins: [remarkGfm, onlyPortable],
    rehypePlugins: [labelled, rendering(headings, planned, highlight)],
  });
  return {
    html: renderToStaticMarkup(
      <Content components={{ Code, Diagram, Tab, Tabs, Note }} />,
    ),
    headings,
  };
}

/** The page as plain Markdown, for people and programs that want only the text. */
export function plainMarkdown(
  source: string,
  site: string,
  planned: ReadonlySet<string> = new Set(),
): string {
  let code = false;
  return source
    .split("\n")
    .map((line) => {
      if (line.startsWith("```")) {
        code = !code;
        return line.replace(/ (?:from="[^"]*"|needs="[^"]*"|twoslash)/g, "");
      }
      if (code) return line;
      return line
        .replace(/^<Tab title="([^"]*)">$/, "**$1**")
        .replace(/^<\/?(?:Tabs|Tab|Note)>$/, "")
        .replace(
          /\[([^\]]*)\]\((\/[^)]*)\)/g,
          (_link, text: string, path: string) =>
            planned.has(path.replace(/#.*/, ""))
              ? `${text} (being written)`
              : `[${text}](${site}${path})`,
        );
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}
