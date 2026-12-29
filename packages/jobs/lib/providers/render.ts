/**
 * The first-party summon provider for Render: `renderJob`, a Render one-off
 * job per summoned unit, through Render's REST API with an API key, so no
 * SDK is needed. Bun only.
 *
 * @module
 */
export { renderJob, type RenderJobOptions } from "./render/job";
