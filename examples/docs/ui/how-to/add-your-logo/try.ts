import { z } from "zod";

const Config = z.object({
  brand: z.object({
    name: z.string(),
    logo: z.string(),
    logoDark: z.string(),
  }),
});

const page = await fetch("http://localhost:3000/admin/jobs/");
const html = await page.text();
const title = /<title>([^<]*)<\/title>/.exec(html)?.[1];
console.log(`Title: ${title}`);

// The settings the page carries, in its config element.
const json = /<script type="application\/json"[^>]*>([^<]*)</.exec(html);
const { brand } = Config.parse(JSON.parse(json?.[1] ?? "{}"));
console.log(`Brand: ${brand.name}, ${brand.logo}, ${brand.logoDark}`);

const policy = page.headers.get("content-security-policy") ?? "";
const images = policy.split("; ").find((part) => part.startsWith("img-src"));
console.log(`Images from: ${images}`);

const logo = await fetch("http://localhost:3000/brand/logo.svg");
console.log(`Logo: ${logo.status} ${logo.headers.get("content-type")}`);
