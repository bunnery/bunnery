import { mountJobsUi } from "@bunnery/ui/jobs/mount";
import { menuLinks, messages, readSections } from "./menu";

function byId(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`No #${id} element`);
  return element;
}
const menu = byId("menu");
const base = "/admin/jobs";
const apiBase = "/admin/jobs-api";

// Which sections to list: what the API serves and allows.
const sections = await readSections(apiBase);

const ui = mountJobsUi(byId("content"), {
  apiBase,
  basePath: base,
  locales: ["en", "fr"],
  messages,
  onNavigate: (to) => history.pushState(null, "", to),
  // Called once the dashboard has drawn, and again whenever a
  // name changes: a new language, a translation arriving.
  onSectionLabels: (names) => {
    menu.replaceChildren(
      ...menuLinks(sections, names, base).map(({ href, text }) => {
        const link = document.createElement("a");
        link.href = href;
        link.textContent = text;
        link.addEventListener("click", (event) => {
          event.preventDefault();
          history.pushState(null, "", href);
          ui.navigate(href.slice(base.length) || "/");
        });
        return link;
      }),
    );
  },
  onLocaleChange: (locale) => {
    document.documentElement.lang = locale;
  },
});

const language = byId("language");
language.addEventListener("change", () => {
  if (language instanceof HTMLSelectElement) ui.setLocale(language.value);
});
