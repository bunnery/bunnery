import { z } from "zod";

const Config = z.object({
  shell: z.string(),
  sections: z.record(z.string(), z.boolean()),
});

const page = await fetch("http://localhost:3000/admin/jobs/");
const html = await page.text();
// The settings the page carries, in its config element.
const json = /<script type="application\/json"[^>]*>([^<]*)</.exec(html);
const config = Config.parse(JSON.parse(json?.[1] ?? "{}"));

const off = Object.entries(config.sections)
  .filter(([, on]) => !on)
  .map(([id]) => id);
console.log(`Frame: ${config.shell}`);
console.log(`Sections left out: ${off.join(", ")}`);

// A section left out is presentation only: the API still answers.
const api = await fetch("http://localhost:3000/admin/jobs-api/summon");
console.log(`The API's summon route: ${api.status}`);
