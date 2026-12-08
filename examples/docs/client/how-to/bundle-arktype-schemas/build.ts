import { precompile } from "@ark/aot/unplugin";

const result = await Bun.build({
  entrypoints: ["./check.ts"],
  outdir: "./dist",
  target: "browser",
  minify: true,
  plugins: [precompile.bun()],
});

const code = await result.outputs[0].text();
// A message only arktype's parser holds.
const parser = code.includes("is unresolvable");
console.log(parser ? "parser bundled" : "parser left out");
