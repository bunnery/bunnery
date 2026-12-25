import { Layout } from "./layout/Layout";
import { switchedOff } from "./layout/nav";
import { useSectionLabel } from "./layout/sectionLabel";
import { useNav } from "./layout/useNav";
import { useUiConfig } from "./context";
import { LiveProvider } from "./live";
import { Routes } from "./router";
import { buildRoutes } from "./routes";
import { NotFoundScreen } from "./screens/NotFound";

/** The app, below the providers and loaded meta: the live socket, layout, nav, and the matched screen. */
export function App() {
  const nav = useNav();
  const { sections } = useUiConfig();
  const label = useSectionLabel();
  const off = switchedOff(sections).map((section) => ({
    ...section,
    label: label(section.id),
  }));
  return (
    <LiveProvider>
      <Layout nav={nav}>
        <Routes
          routes={buildRoutes(nav, off)}
          notFound={<NotFoundScreen />}
        />
      </Layout>
    </LiveProvider>
  );
}
