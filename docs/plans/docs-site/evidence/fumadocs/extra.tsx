import { Children, type ReactElement, type ReactNode } from 'react';
import { Tabs as FTabs, Tab as FTab } from 'fumadocs-ui/components/tabs';
import { renderMermaidSVG } from 'beautiful-mermaid';
type P = { title: string; children?: ReactNode };
export function Tabs({ children }: { children?: ReactNode }) {
  const tabs = Children.toArray(children).filter((c): c is ReactElement<P> => typeof c === 'object' && 'props' in c);
  return <FTabs items={tabs.map((t) => t.props.title)}>{tabs.map((t) => <FTab key={t.props.title} value={t.props.title}>{t.props.children}</FTab>)}</FTabs>;
}
export const Tab = ({ children }: P) => <>{children}</>;
export const Mermaid = ({ chart }: { chart: string }) => <div dangerouslySetInnerHTML={{ __html: renderMermaidSVG(chart, { bg: 'var(--color-fd-background)', fg: 'var(--color-fd-foreground)', transparent: true }).replace(/@import url[^;]*;/, '') }} />;
