import { renderMermaidSVG } from "beautiful-mermaid";
/** ```mermaid to an inline SVG, at build time. */
export const remarkMermaid = () => (tree) => {
  const walk = (n) => n.children?.forEach((c, i) => {
    if (c.type === "code" && c.lang === "mermaid") {
      const svg = renderMermaidSVG(c.value, { bg: "var(--sl-color-bg)", fg: "var(--sl-color-text)", transparent: true }).replace(/@import url[^;]*;/, "");
      n.children[i] = { type: "mdxJsxFlowElement", name: "div", attributes: [{ type: "mdxJsxAttribute", name: "set:html", value: svg }], children: [] };
    } else walk(c);
  });
  walk(tree);
};
