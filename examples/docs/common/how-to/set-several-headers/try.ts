import { app } from "./server";

const report = await app.fetch("/report");
console.log("content-type:", report.headers.get("content-type"));
console.log("cache-control:", report.headers.get("cache-control"));
console.log("x-report-id:", report.headers.get("x-report-id"));
console.log("link:", report.headers.get("link"));

const csv = await app.fetch("/export");
console.log("content-type:", csv.headers.get("content-type"));
console.log("disposition:", csv.headers.get("content-disposition"));

const wrong = await app.fetch("/wrong");
console.log(wrong.status, await wrong.text());
