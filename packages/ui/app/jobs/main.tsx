import { boot } from "./boot";
/**
 * The browser entry point `Bun.build` bundles: the stylesheets (emitted as
 * CSS files) and the app. Everything else lives in `boot.tsx`, so tests can
 * start the app without this module's import-time side effect.
 *
 * Every stylesheet of the app is imported here, the screens' too, and no
 * other module imports one: `@bunnery/ui/jobs/embed` is the app as source
 * for a host's bundler, and must bring none of these unscoped rules to the
 * host's page (the host links the scoped `mount.css`, made from this
 * entry's). The order is the one the screens' own imports gave, which the
 * cascade depends on. `__tests__/embedStyles.test.ts` fails a stylesheet
 * imported anywhere else, or one under `app/jobs/` left out of here.
 */
import "./screens/job/job.css";
import "./screens/logs/logs.css";
import "./screens/workers/actions/workerActions.css";
import "./screens/queues/queues.css";
import "./analytics/analytics.css";
import "./screens/overview/sections.css";
import "./screens/events/events.css";
import "../docs/screens/docs/schema/schema.css";
import "../docs/screens/docs/http/http.css";
import "../docs/screens/docs/ws/ws.css";
import "./screens/runners/actions/actions.css";
import "./screens/runners/runners.css";
import "./screens/workers/workers.css";
import "./screens/providers/providers.css";
import "./screens/queues/panels/jobDefaults/jobDefaults.css";
import "../kit/styles/tokens.css";
import "../kit/styles/base.css";
import "../kit/components/components.css";

boot();
