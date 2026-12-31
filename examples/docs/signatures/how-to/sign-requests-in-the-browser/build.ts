// Bundles page.ts for a browser, and checks its contents.
const result = await Bun.build({
  entrypoints: ["page.ts"],
  outdir: "public",
  target: "browser",
  minify: true,
});
if (!result.success) {
  const { logs } = result;
  throw new AggregateError(logs, "the build failed");
}

const [output] = result.outputs;
const code = (await output?.text()) ?? "";
console.log("Built:", output?.path.split("/").pop());
console.log("Under 16 kB:", code.length < 16_000);
console.log("No node: modules:", !/["']node:/.test(code));
const verifier = code.includes("verifyRequest");
console.log("No verifier:", !verifier);
