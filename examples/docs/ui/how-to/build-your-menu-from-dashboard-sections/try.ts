import { jobsSectionLabels, menuLinks, messages, readSections } from "./menu";

const sections = await readSections("http://localhost:3000/admin/jobs-api");
const base = "/admin/jobs";

for (const [lang, names] of [
  ["en", jobsSectionLabels()],
  ["fr", jobsSectionLabels(messages.fr)],
] as const) {
  const links = menuLinks(sections, names, base);
  console.log(`${lang}: ${links.map((link) => link.text).join(" · ")}`);
}
