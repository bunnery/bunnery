/**
 * The host's own React app: a header with a language menu of its own, and
 * the jobs UI rendered inside it by `<JobsConsole>`, with the host's React.
 * The host owns the language: it passes `locale`, and a new value switches
 * the UI as a mount's `setLocale()` does. Its side menu names the UI's
 * sections as the UI shows them, from `onSectionLabels`.
 */
import { jobsSectionLabels } from "@bunnery/ui/jobs/browser";
import { JobsConsole } from "@bunnery/ui/jobs/embed";
import { useState } from "react";

/** The languages the host offers, by its own menu. */
const LANGUAGES = [
  ["de", "Deutsch"],
  ["fr", "Français"],
  ["ar-XB", "ar-XB (test)"],
  ["en", "English"],
] as const;

/** The host's page: its header with a language menu, and the jobs UI. */
export function App() {
  const [locale, setLocale] = useState("de");
  // English until the UI tells the names it shows.
  const [names, setNames] = useState(() => jobsSectionLabels());
  return (
    <div>
      <header>
        <p>Acme admin</p>
        <label>
          Language{" "}
          <select
            id="host-language"
            value={locale}
            onChange={(event) => setLocale(event.target.value)}
          >
            {LANGUAGES.map(([tag, name]) => (
              <option
                key={tag}
                value={tag}
              >
                {name}
              </option>
            ))}
          </select>
        </label>
      </header>
      <nav id="host-menu">
        {(["overview", "queues", "workers"] as const).map((id) => (
          <a
            key={id}
            data-section={id}
            href={`/admin/jobs${id === "overview" ? "/" : `/${id}`}`}
          >
            {names[id]}
          </a>
        ))}
      </nav>
      <JobsConsole
        apiBase="/admin/jobs-api"
        basePath="/admin/jobs"
        locale={locale}
        locales={["en", "de", "fr", "ar-XB"]}
        messages={{
          de: {
            "jobs.queues.title": "Warteschlangen",
            "jobs.sections.queues": "Warteschlangen",
          },
          fr: {
            "jobs.queues.title": "Files d'attente",
            "jobs.sections.queues": "Files d'attente",
          },
        }}
        onSectionLabels={setNames}
      />
    </div>
  );
}
