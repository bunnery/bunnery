import { expect, test } from "bun:test";
import { painter } from "../src/code";

const paint = await painter();

test("a Dockerfile block is coloured", () => {
  const html = paint('FROM oven/bun:1\nCMD ["bun", "worker.ts"]', "dockerfile");
  expect(html).toContain("<pre");
  // A keyword gets a colour of its own, not the plain foreground.
  expect(html).toMatch(/<span style="color:var\(--[\w-]+\)">FROM<\/span>/);
});

test("a Python block is coloured", () => {
  const html = paint("def run(job):\n    return job.data", "python");
  expect(html).toMatch(/<span style="color:var\(--[\w-]+\)">def<\/span>/);
});

test("a Kotlin block is coloured", () => {
  const html = paint('val name = "Ada"', "kotlin");
  expect(html).toMatch(/<span style="color:var\(--[\w-]+\)">val<\/span>/);
});

test("a language the site does not load is an error", () => {
  expect(() => paint("FROM oven/bun:1", "no-such-language")).toThrow();
});
