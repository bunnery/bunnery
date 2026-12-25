/**
 * The security app's entry: every stylesheet of the app, the screens'
 * included, and the boot. No other module imports a stylesheet:
 * `@bunnery/ui/security/embed` is the app as source for a host's bundler,
 * and must bring none of these unscoped rules to the host's page (the host
 * links the scoped `mount.css`, made from this entry's). The order is the
 * one the screens' own imports gave, which the cascade depends on.
 * `__tests__/embedStyles.test.ts` fails a stylesheet imported anywhere
 * else, or one under `app/security/` left out of here.
 */
import { boot } from "./boot";
import "../docs/screens/docs/schema/schema.css";
import "../docs/screens/docs/http/http.css";
import "../docs/screens/docs/ws/ws.css";
import "./screens/lists/lists.css";
import "./screens/services/services.css";
import "./screens/policies/policies.css";
import "./screens/sessions/sessions.css";
import "./screens/partners/partners.css";
import "../kit/charts/charts.css";
import "./analytics/analytics.css";
import "../kit/styles/tokens.css";
import "../kit/styles/base.css";
import "../kit/components/components.css";
import "./security.css";
// The idle guard's screens: a page entry's, never the kit's, so the idle
// embed's source pulls in no stylesheet of its own.
import "../kit/idle/idle.css";

boot();
