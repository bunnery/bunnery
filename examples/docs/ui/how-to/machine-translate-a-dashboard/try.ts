import { z } from "zod";

const Config = z.object({
  i18n: z.object({
    locale: z.string(),
    onDemand: z.object({ csrfHeader: z.string().nullable() }).nullable(),
    messages: z.record(z.string(), z.record(z.string(), z.string())),
  }),
});
const Wanted = z.object({ messages: z.record(z.string(), z.string()) });

const base = "http://localhost:3000/admin/jobs";
const welsh = { "accept-language": "cy" };

async function config() {
  const page = await fetch(`${base}/`, { headers: welsh });
  const html = await page.text();
  const json = /<script type="application\/json"[^>]*>([^<]*)</.exec(html);
  return Config.parse(JSON.parse(json?.[1] ?? "{}")).i18n;
}

// 1. The page is sent in English where Welsh is missing.
const first = await config();
const pager = first.messages.cy?.["kit.pager.label"];
console.log(`Page in ${first.locale}, pager label: ${pager ?? "English"}`);

// 2. The page then asks for what its screen showed, as the
//    browser does about 100 ms after it renders.
const keys = ["kit.pager.label", "kit.error.retry"];
const headers = new Headers({ "content-type": "application/json" });
const csrf = first.onDemand?.csrfHeader;
if (csrf) headers.set(csrf, "1"); // the API's CSRF header, if any
const asked = await fetch(`${base}/i18n/cy/wanted`, {
  method: "POST",
  headers,
  body: JSON.stringify({ keys }),
});
const { messages } = Wanted.parse(await asked.json());
console.log(`Translated: ${messages["kit.pager.label"]}`);

// 3. The next page load carries it from the start.
const next = await config();
console.log(`Next load: ${next.messages.cy?.["kit.pager.label"]}`);
