/** Spike: MDX + React + Shiki + Twoslash to static files, on Bun alone. */
import { rm, mkdir, cp } from "node:fs/promises";
import { join } from "node:path";
import { evaluate } from "@mdx-js/mdx";
import { renderToStaticMarkup } from "react-dom/server";
import * as runtime from "react/jsx-runtime";
import remarkGfm from "remark-gfm";
import rehypeSlug from "rehype-slug";
import { createHighlighter } from "shiki";
import { transformerTwoslash, rendererRich } from "@shikijs/twoslash";
import { render as renderDiagram } from "pele";
import { Page, components, type PageData } from "./page";

const SITE = "https://bun.kingsleyweb.net";
const root = join(import.meta.dir, "..");
const content = process.env.CONTENT ?? join(root, "../../sample");
const out = process.env.OUT ?? join(root, "dist");
const t0 = performance.now();
const highlighter = await createHighlighter({
  themes: ["github-light-high-contrast", "github-dark-high-contrast"],
  langs: ["ts", "tsx", "sh", "json", "text"],
});

type Node = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: Node[]; data?: { meta?: string } };
const text = (n: Node): string => n.value ?? (n.children ?? []).map(text).join("");

let diagrams = 0;
/** One TypeScript environment for every hover on the site: a new one per block made 300 pages take 125 s. */
const hovers = transformerTwoslash({ renderer: rendererRich(), twoslashOptions: { compilerOptions: { module: 200, moduleResolution: 100, types: ["bun"] } as never } });

/** Highlights fences, turns ```mermaid into an inline SVG, and collects the headings. */
function rehypeCode(toc: { id: string; text: string }[]) {
  return () => (tree: Node) => {
    const walk = (node: Node) => {
      node.children?.forEach((child, i) => {
        if (child.tagName === "h2") toc.push({ id: String(child.properties?.id), text: text(child) });
        const code = child.tagName === "pre" ? child.children?.[0] : undefined;
        if (code?.tagName !== "code") return walk(child);
        const lang = String((code.properties?.className as string[] | undefined)?.[0] ?? "language-text").slice(9);
        const meta = code.data?.meta ?? "";
        const title = /title="([^"]+)"/.exec(meta)?.[1];
        const source = text(code).replace(/\n$/, "");
        if (lang === "mermaid") {
          const id = "d" + diagrams++;
          node.children![i] = jsx("Diagram", { wide: renderDiagram(source, { idPrefix: id }).svg, narrow: renderDiagram(source, { idPrefix: id + "n", maxWidth: 330 }).svg });
          return;
        }
        const html = highlighter.codeToHtml(source, {
          lang,
          themes: { light: "github-light-high-contrast", dark: "github-dark-high-contrast" },
          defaultColor: false,
          transformers: /\btwoslash\b/.test(meta)
            ? [hovers]
            : [],
        });
        node.children![i] = jsx("Code", { html, title: title ?? "", lang });
      });
    };
    walk(tree);
  };
}
function jsx(name: string, props: Record<string, string>): Node {
  return { type: "mdxJsxFlowElement", name, attributes: Object.entries(props).map(([k, value]) => ({ type: "mdxJsxAttribute", name: k, value })), children: [] } as never;
}

await rm(out, { recursive: true, force: true });
await mkdir(join(out, "assets"), { recursive: true });
const client = await Bun.build({ entrypoints: [join(root, "src/client.ts"), join(root, "src/site.css")], outdir: join(out, "assets"), minify: true, naming: "[name]-[hash].[ext]", external: ["/pagefind/*", "/fonts/*"] });
const asset = (ext: string) => "/assets/" + client.outputs.find((o) => o.path.endsWith(ext) && o.kind !== "chunk")!.path.split("/").pop()!;
const assets = { js: asset(".js"), css: asset(".css") };
await cp(join(root, "public"), out, { recursive: true });

const pages: (PageData & { body: string })[] = [];
for await (const file of new Bun.Glob("**/*.mdx").scan(content)) {
  const raw = await Bun.file(join(content, file)).text();
  const [, front, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw)!;
  const meta = Bun.YAML.parse(front) as { title: string; navTitle: string; description: string };
  const toc: PageData["toc"] = [];
  const { default: Content } = await evaluate(body, { ...runtime, baseUrl: import.meta.url, remarkPlugins: [remarkGfm], rehypePlugins: [rehypeSlug, rehypeCode(toc)] } as never);
  const url = `/${file.replace(/(\/index)?\.mdx$/, "")}/`;
  pages.push({ ...meta, url, site: SITE, toc, assets, body: `# ${meta.title}\n\n${meta.description}\n${body}`, html: renderToStaticMarkup(<Content components={components} />), modified: "2026-12-05", nav: [] });
}
const order = ["quick-start", "rate-limits"];
pages.sort((a, b) => order.findIndex((o) => a.url.includes(o)) - order.findIndex((o) => b.url.includes(o)));
const nav = pages.map((p) => ({ url: p.url, title: p.navTitle }));
for (const p of pages) {
  await Bun.write(join(out, p.url, "index.html"), "<!doctype html>" + renderToStaticMarkup(<Page {...p} nav={nav} />));
  await Bun.write(join(out, p.url.slice(0, -1) + ".md"), p.body);
}
await Bun.write(join(out, "404.html"), "<!doctype html><html lang=en><meta charset=utf-8><meta name=robots content=noindex><title>Page not found</title><h1>Page not found</h1><a href=/>Home</a>");
await Bun.write(join(out, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${pages.map((p) => `<url><loc>${SITE}${p.url}</loc><lastmod>${p.modified}</lastmod></url>`).join("")}</urlset>`);
await Bun.write(join(out, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`);
await Bun.write(join(out, "llms.txt"), `# bun-node\n\n${pages.map((p) => `- [${p.title}](${SITE}${p.url.slice(0, -1)}.md): ${p.description}`).join("\n")}\n`);
const t1 = performance.now();
const pf = Bun.spawnSync([join(root, "node_modules/.bin/pagefind"), "--site", out], { stdout: "pipe", stderr: "pipe" });
if (pf.exitCode !== 0) throw new Error(pf.stderr.toString());
console.log(`pages ${pages.length}, render ${(t1 - t0).toFixed(0)} ms, search index ${(performance.now() - t1).toFixed(0)} ms`);
