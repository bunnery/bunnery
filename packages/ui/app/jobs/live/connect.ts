/**
 * The live client, loaded on demand: `LiveProvider` imports this module
 * dynamically, so the page's first script carries none of it and a UI with
 * live updates off never loads it.
 */
export { connectJobsLive } from "@bunnery/jobs/api/contract";
