// What porting costs here: Starlight needs the components imported by each page.
for (const p of ["quick-start", "rate-limits"]) {
  const t = await Bun.file(`../../sample/security/${p}.mdx`).text();
  await Bun.write(`src/content/docs/security/${p}.mdx`, t.includes("<Tabs>") ? t.replace(/\n---\n/, '\n---\nimport { Tabs } from "@astrojs/starlight/components";\nimport Tab from "../../../components/Tab.astro";\n') : t);
}
