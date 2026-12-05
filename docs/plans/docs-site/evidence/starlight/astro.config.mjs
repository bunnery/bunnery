import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import react from "@astrojs/react";
import ecTwoSlash from "expressive-code-twoslash";
import { remarkMermaid } from "./mermaid.mjs";
export default defineConfig({
  markdown: { remarkPlugins: [remarkMermaid] },
  site: "https://bun.kingsleyweb.net",
  integrations: [
    react(),
    starlight({ title: "bun-node", expressiveCode: { plugins: [ecTwoSlash()] }, sidebar: [{ label: "bun-security", items: ["security/quick-start", "security/rate-limits"] }] }),
  ],
});
