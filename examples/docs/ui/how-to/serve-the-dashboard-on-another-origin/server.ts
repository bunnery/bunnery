import { BunHttpAdapter } from "@bunnery/common";
import { jobsUi } from "@bunnery/ui/jobs";

// No jobs and no API here: only the page, and where the
// API is.
const ui = jobsUi({
  apiUrl: "http://localhost:4000/jobs-api",
  // The API's CSRF header, which the page cannot read.
  csrfHeader: "X-Jobs-CSRF",
});

const app = new BunHttpAdapter();
app.use(ui.basePath, ui.router);
await app.listen(3000);
console.log("Dashboard on http://localhost:3000/jobs");
