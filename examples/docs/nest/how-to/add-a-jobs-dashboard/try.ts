import { z } from "zod";

const base = "http://localhost:3000/admin";
const signedIn = { headers: { cookie: "sid=sid-ada" } };

const stranger = await fetch(`${base}/jobs`);
const Problem = z.object({ detail: z.string() });
const problem = Problem.parse(await stranger.json());
console.log("stranger:", stranger.status, problem.detail);

const page = await fetch(`${base}/jobs`, signedIn);
const type = page.headers.get("content-type");
const html = await page.text();
const title = /<title>(.*)<\/title>/.exec(html)?.[1];
console.log("ada:", page.status, type, title);

const api = await fetch(`${base}/jobs-api/queues`, signedIn);
console.log("ada, the API:", api.status);
const refused = await fetch(`${base}/jobs-api/queues`);
console.log("stranger, the API:", refused.status);
