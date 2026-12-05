import { defineConfig } from 'fumadocs-mdx/config';
import { transformerTwoslash } from 'fumadocs-twoslash';
import { rehypeCodeDefaultOptions, remarkMdxMermaid } from 'fumadocs-core/mdx-plugins';
export default defineConfig({ mdxOptions: { remarkPlugins: (v) => [remarkMdxMermaid, ...v], rehypeCodeOptions: { themes: { light: 'github-light', dark: 'github-dark' }, transformers: [...(rehypeCodeDefaultOptions.transformers ?? []), transformerTwoslash()] } } });
